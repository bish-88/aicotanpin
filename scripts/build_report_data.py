# -*- coding: utf-8 -*-
"""AICO単品 廃棄削減・チャンス商品レポートのデータを元CSVから再集計するスクリプト。

使い方:
    pip install pandas numpy
    python scripts/build_report_data.py data/raw/AICO11_16to11_30.csv data/raw/AICO12_1to12_13.csv

出力:
    report/data/*.json   … 各データセット（行データ＋集計条件のメタ情報）
    report/data/data.js  … report/index.html がダブルクリックでも開けるよう、上記をまとめたJS

判定基準は docs/指標定義.md を参照。基準値は下の「判定パラメータ」で変更できます。
"""
import argparse
import base64
import gzip
import json
import os
from pathlib import Path

import numpy as np
import pandas as pd

# ---- 判定パラメータ -------------------------------------------------------
STORES = ['豊中服部元町一丁目', '吹田豊津中学校前', '新御堂筋上新田', '吹田青山台三丁目']
PERIODS = [  # (期間区分, 開始日, 終了日)
    ('11/16-11/30', '2026-11-16', '2026-11-30'),
    ('12/1-12/6', '2026-12-01', '2026-12-06'),
    ('12/7-12/13', '2026-12-07', '2026-12-13'),
]
PREV, CUR = '12/1-12/6', '12/7-12/13'   # 前週比・前週差の比較対象
EARLY_SOLDOUT_MIN = 17 * 60   # 「早い品切れ」とみなす時刻（17:00より前）
MIN_ORDER_DAYS = 7            # 単品判定の対象とする最低発注日数（28日中）
CHANCE_EARLY_RATE = 0.5       # チャンス：17時前品切が発注日の50%以上
CHANCE_MAX_WASTE = 0.06       # チャンス：廃棄率6%以下
WASTE_RATE = 0.12             # 減らす／振り分け：廃棄率12%以上
WASTE_YEN = 1000              # 減らす／振り分け：廃棄高1,000円以上
WASTE_EARLY_RATE = 0.3        # 減らす：17時前品切30%未満、振り分け：30%以上
CHAIN_MIN_STORES = 3          # 全店共通チャンス：3店舗以上
LUNCH_PEAK_MIN = 12 * 60      # 「昼ピーク前の品切れ」とみなす時刻（12:00より前）

# 元データのCLASS名 → レポートの20カテゴリ（指定順）
CLASS_MAP = {
    '弁当': '弁当', 'チルド弁当': 'チルド弁当', '長鮮度チルド弁当': 'チルド弁当', '寿司': '常温寿司',
    'おにぎり': 'おにぎり', 'サンドイッチ': '調理パン', '長鮮度サンドイッチ': '調理パン',
    'ロール・その他': '調理パン', '長鮮度ロール・その他': '調理パン', 'ワンハンドスナック他': 'ワンハンドスナック',
    '冷し麺': '冷し麺', 'ホット麺': 'ホット麺', 'パスタ': 'パスタ', '焼そば他': '焼きそば他', 'サラダ': 'サラダ',
    'オリジナル惣菜': 'オリジナル惣菜', 'オリジナル軽食': 'オリジナル軽食', 'チルド和洋菓子': 'チルド和洋菓子',
    '食卓パン': '食卓パン', 'ＬＷオリジナル食卓パン': '食卓パン', '菓子パン': '菓子パン', '惣菜パン': '惣菜パン',
    '健康・機能性ベーカリー': '健康・機能性ベーカリー', 'ＬＷ農産（野菜）ＡＩ．ＣＯ': 'カット野菜',
    'カットフルーツＡＩ．ＣＯ': 'カットフルーツ',
}
CATEGORIES = ['弁当', 'チルド弁当', '常温寿司', 'おにぎり', '調理パン', 'ワンハンドスナック', '冷し麺', 'ホット麺',
              'パスタ', '焼きそば他', 'サラダ', 'オリジナル惣菜', 'オリジナル軽食', 'チルド和洋菓子', '食卓パン',
              '菓子パン', '惣菜パン', '健康・機能性ベーカリー', 'カット野菜', 'カットフルーツ']
DOW = '月火水木金土日'
NUM_COLS = ['仕入数', '販売数', '廃棄数', '廃棄高', '販売高', '荒利益高', '品切回数']
DAY_COLS = ['客数', '降水量', '最高気温', '最低気温', '湿度']   # 店舗×日で1つの値（全単品の行に同じ値）


def r0(v, n=0):
    return None if v is None or pd.isna(v) or np.isinf(v) else round(float(v), n)


def hm(v):
    return None if pd.isna(v) else f"{int(v) // 60}:{int(v) % 60:02d}"


def to_min(t):
    try:
        h, m = str(t).split(':')
        return int(h) * 60 + int(m)
    except ValueError:
        return np.nan


def extend_periods(last_day):
    """PERIODS の最終日より後のデータがあれば、月曜始まりの週を自動で追加し、比較対象（PREV/CUR）を直近2期間にする。"""
    global PREV, CUR
    end = pd.Timestamp(PERIODS[-1][2])
    while end < last_day:
        s = end + pd.Timedelta(days=1)
        e = min(s + pd.Timedelta(days=6 - s.dayofweek), last_day)
        PERIODS.append((f'{s.month}/{s.day}-{e.month}/{e.day}', s.strftime('%Y-%m-%d'), e.strftime('%Y-%m-%d')))
        end = e
    PREV, CUR = PERIODS[-2][0], PERIODS[-1][0]


def load(paths):
    d = pd.concat([pd.read_csv(p, encoding='cp932', na_values=['*'], dtype={'品切時刻': str}) for p in paths],
                  ignore_index=True)
    d = d[d['店舗名'].isin(STORES)].copy()
    d['date'] = pd.to_datetime(d['年月日'])
    extend_periods(d.date.max())
    d['期間'] = None
    for name, s, e in PERIODS:
        d.loc[(d.date >= s) & (d.date <= e), '期間'] = name
    d = d[d['期間'].notna()].copy()
    for c in NUM_COLS:
        d[c] = pd.to_numeric(d[c], errors='coerce').fillna(0)
    for c in DAY_COLS + ['在庫数']:
        d[c] = pd.to_numeric(d[c], errors='coerce')   # '*' は欠損のまま（0にしない）
    d['天気コード'] = d['天気'].astype(str).str.strip("'") if '天気' in d else None
    d['soT'] = d['品切時刻'].map(to_min)
    d['曜日'] = d.date.dt.dayofweek.map(lambda i: DOW[i])
    d['早期品切'] = ((d.品切回数 > 0) & (d.soT < EARLY_SOLDOUT_MIN) & (d.販売数 > 0)).astype(int)
    d['発注日'] = (d.仕入数 > 0).astype(int)
    d['報告カテゴリ'] = d['CLASS名'].map(CLASS_MAP)
    unknown = sorted(set(d.loc[d.報告カテゴリ.isna(), 'CLASS名'].dropna()))
    if unknown:
        print('警告: カテゴリ対応のないCLASS名があります（cat_storeから除外）:', unknown)
    return d


def build(d, input_label):
    out = {}
    nd = d.groupby('期間').date.nunique()

    # 期間合計
    t = d.groupby('期間')[['仕入数', '販売数', '廃棄数', '廃棄高', '販売高', '荒利益高']].sum()
    out['period_total'] = [
        {'期間': p, '日数': int(nd[p]), '廃棄高': r0(r.廃棄高), '販売高': r0(r.販売高), '廃棄数': r0(r.廃棄数),
         '1日廃棄高': r0(r.廃棄高 / nd[p]), '1日販売高': r0(r.販売高 / nd[p]), '1日廃棄数': r0(r.廃棄数 / nd[p], 1),
         '廃棄高率': r0(r.廃棄高 / r.販売高 * 100, 2),
         # 荒利益高：空欄（*）は販売も廃棄もない行だけなので0として合計
         '荒利益高': r0(r.荒利益高), '1日荒利益高': r0(r.荒利益高 / nd[p]), '荒利益率': r0(r.荒利益高 / r.販売高 * 100, 2)}
        for p, r in t.iterrows()]

    # 店舗×期間
    t = d.groupby(['店舗名', '期間'])[['廃棄高', '販売高']].sum().reset_index()
    out['store_period'] = [{'店舗名': r.店舗名, '期間': r.期間, '1日廃棄高': r0(r.廃棄高 / nd[r.期間]),
                            '廃棄高率': r0(r.廃棄高 / r.販売高 * 100, 2)} for r in t.itertuples()]

    # 曜日（4店合計／店舗別）
    t = d.groupby('曜日').agg(廃棄高=('廃棄高', 'sum'), 販売高=('販売高', 'sum'), 日数=('date', 'nunique'))
    out['dow'] = [{'曜日': w, '日数': int(t.loc[w, '日数']), '1日廃棄高': r0(t.loc[w, '廃棄高'] / t.loc[w, '日数']),
                   '廃棄高率': r0(t.loc[w, '廃棄高'] / t.loc[w, '販売高'] * 100, 2)} for w in DOW if w in t.index]
    t = d.groupby(['店舗名', '曜日']).agg(廃棄高=('廃棄高', 'sum'), 販売高=('販売高', 'sum'),
                                       日数=('date', 'nunique')).reset_index()
    out['store_dow'] = [{'店舗名': r.店舗名, '曜日': r.曜日, '日数': int(r.日数), '1日廃棄高': r0(r.廃棄高 / r.日数),
                         '廃棄高率': r0(r.廃棄高 / r.販売高 * 100, 2)} for r in t.itertuples()]

    # CLASS別廃棄高（元データのCLASS名のまま）
    t = d.groupby('CLASS名')[['廃棄高', '販売高']].sum()
    t = t[t.廃棄高 > 0].sort_values('廃棄高', ascending=False)
    out['class_waste'] = [{'カテゴリ': k, '廃棄高': r0(r.廃棄高), '廃棄高率': r0(r.廃棄高 / r.販売高 * 100, 1)}
                          for k, r in t.iterrows()]

    # 20カテゴリ×店舗（4店合計含む）×期間（28日計含む）
    out['cat_store'] = build_cat_store(d, nd)

    # 店舗×単品の判定
    W, M, C, cc = judge_items(d)
    out['waste_items'], out['mixed_items'], out['chance_items'], out['chain_chance'] = W, M, C, cc

    # 画面側で判定基準を変えて再判定するための明細（店舗×単品の合計・期間別・曜日別）
    out['items'] = build_items(d)
    out['days'] = build_days(d)
    out['daily'] = build_daily(d)
    out['quality'] = build_quality(d)
    out['meta'] = {
        'stores': STORES, 'periods': [{'期間': p, '開始': s, '終了': e, '日数': int(nd.get(p, 0))} for p, s, e in PERIODS],
        'prev': PREV, 'cur': CUR, 'categories': CATEGORIES, 'class_map': CLASS_MAP,
        'dow_days': {w: int(d[d.曜日 == w].date.nunique()) for w in DOW},
        'thresholds': {'min_order_days': MIN_ORDER_DAYS, 'early_soldout_min': EARLY_SOLDOUT_MIN,
                       'chance_early_rate': CHANCE_EARLY_RATE, 'chance_max_waste': CHANCE_MAX_WASTE,
                       'waste_rate': WASTE_RATE, 'waste_yen': WASTE_YEN, 'waste_early_rate': WASTE_EARLY_RATE,
                       'chain_min_stores': CHAIN_MIN_STORES, 'lunch_peak_min': LUNCH_PEAK_MIN},
        'input': input_label,
        'generated': pd.Timestamp.now(tz='Asia/Tokyo').strftime('%Y-%m-%d'),
        'last_day': d.date.max().strftime('%Y-%m-%d'),
    }
    return out


ITEM_STATS = ['仕入数', '販売数', '廃棄数', '廃棄高', '販売高', '荒利益高', '発注日', '早期品切', '昼前品切', '品切日', '廃棄日',
              '在庫記録日', '在庫合計']


def build_days(d):
    """店舗×日の客数・天気と、AICO単品の販売・廃棄の合計。客数は店舗全体の客数（AICO以外も含む）。"""
    g = d.groupby(['店舗名', 'date'])
    day = g[DAY_COLS].first().join(g['天気コード'].first()).join(g['期間'].first()).join(g['曜日'].first())
    day = day.join(g[['販売高', '廃棄高', '販売数', '廃棄数', '荒利益高']].sum()).reset_index()
    cols = ['店舗名', '日付', '期間', '曜日', '客数', '降水量', '最高気温', '最低気温', '湿度', '天気コード', '販売高', '廃棄高', '販売数', '廃棄数', '荒利益高']
    rows = []
    for r in day.itertuples():
        rows.append([r.店舗名, r.date.strftime('%Y-%m-%d'), r.期間, r.曜日] +
                    [None if pd.isna(v) else (int(v) if float(v).is_integer() else float(v)) for v in (r.客数, r.降水量, r.最高気温, r.最低気温, r.湿度)] +
                    [r.天気コード, int(r.販売高), int(r.廃棄高), int(r.販売数), int(r.廃棄数), int(r.荒利益高)])
    return {'cols': cols, 'rows': rows}


def build_items(d):
    """店舗×単品ごとに、28日合計・期間別・曜日別の基本量をまとめる（判定は画面側で行う）。

    出力は列名＋行配列の形にしてサイズを抑える。統計量の並びは ITEM_STATS。
    """
    d = d.copy()
    d['昼前品切'] = ((d.品切回数 > 0) & (d.soT < LUNCH_PEAK_MIN) & (d.販売数 > 0)).astype(int)
    d['品切日'] = ((d.品切回数 > 0) & (d.販売数 > 0)).astype(int)
    d['廃棄日'] = (d.廃棄数 > 0).astype(int)
    d['在庫記録日'] = d['在庫数'].notna().astype(int)        # 在庫数は一部の行にしかない（意味は docs/指標定義.md）
    d['在庫合計'] = d['在庫数'].fillna(0)
    # DIV名・SUBCLASS名は単品ごとに1つ（店舗×DEPT×CLASS×商品で一意なことを確認済み）なので、キーに足しても行は分かれない
    k = ['店舗名', 'DEPT名', 'CLASS名', '報告カテゴリ', '商品名', 'DIV名', 'SUBCLASS名']
    d['報告カテゴリ'] = d['報告カテゴリ'].fillna('（対応なし）')
    med = d.groupby(k).soT.median()   # judge_items の「品切時刻中央」と同じ定義
    d = d[(d[['仕入数', '販売数', '廃棄数']].sum(axis=1) > 0)]
    tot = d.groupby(k)[ITEM_STATS].sum()
    per = d.groupby(k + ['期間'])[ITEM_STATS].sum()
    dow = d.groupby(k + ['曜日'])[ITEM_STATS].sum()
    pnames = [p for p, _, _ in PERIODS]
    rows = []
    for key, r in tot.iterrows():
        def vec(frame, labels, lv):
            out = []
            for lab in labels:
                try:
                    out.append([int(round(v)) for v in frame.loc[key + (lab,)].tolist()])
                except KeyError:
                    out.append([0] * len(ITEM_STATS))
            return out
        m = med.get(key, np.nan)
        rows.append([key[0], key[1], key[2], key[3], key[4],
                     [int(round(v)) for v in r.tolist()], None if pd.isna(m) else int(m),
                     vec(per, pnames, '期間'), vec(dow, list(DOW), '曜日'), key[5], key[6]])
    return {'cols': ['店舗名', 'DEPT名', 'CLASS名', '報告カテゴリ', '商品名', '合計', '品切時刻中央分', '期間別', '曜日別', 'DIV名', 'SUBCLASS名'],
            'stats': ITEM_STATS, 'periods': pnames, 'dows': list(DOW), 'rows': rows}


DAILY_COLS = ['日', '仕入数', '販売数', '廃棄数', '品切分', '在庫数', '販売高', '廃棄高', '荒利益高', '値引額']


def estimate_discount(x, fallback):
    """推定値引額 ＝ その日の定価 × 販売数 − 販売高。元CSVに値引の列がないための推定。

    定価は仕入売価÷仕入数。仕入のない日は直前（なければ直後）の仕入日の値、仕入が一度もなければ他店の値を使う。
    標準売価が変わった商品で、新旧どちらかの売価どおりに売れている日は値引とみなさない。
    1円の差は端数処理なので無視する。
    """
    unit = (x.iv / x.b.where(x.b > 0)).where(x.iv > 0)
    seen = unit.dropna()
    lst = unit.ffill().bfill().fillna(fallback)
    d = lst * x.s - x.y
    if len(seen) and seen.max() / seen.min() > 1.01:
        up = x.y / x.s.where(x.s > 0)
        d = d.where(~(((up / seen.min() - 1).abs() < 0.011) | ((up / seen.max() - 1).abs() < 0.011)), 0)
    return d.where((x.s > 0) & (d > 1.5), 0).fillna(0).round().astype(int)


def build_daily(d):
    """店舗×単品×日の明細。画面側の推奨・機会損失・シミュレーションはすべてこの明細から計算する。

    品切分は品切時刻（0時からの分、品切れなしは -1）。在庫数は閉店時在庫（空欄は None のまま渡し、0 と区別する）。
    同じ日・同じ単品が価格改定などで2行に分かれているものは1行に合算する。
    """
    k = ['店舗名', 'DIV名', 'DEPT名', 'CLASS名', 'SUBCLASS名', '報告カテゴリ', '商品名']
    d = d.copy()
    d['報告カテゴリ'] = d['報告カテゴリ'].fillna('（対応なし）')
    active = (d[['仕入数', '販売数', '廃棄数']].sum(axis=1) > 0) | (d.品切回数 > 0)
    a = d[active].copy()
    a['仕入売価'] = pd.to_numeric(a['仕入売価'], errors='coerce').fillna(0)
    a['単価'] = a.仕入売価 / a.仕入数.replace(0, np.nan)
    a['so'] = a.soT.where(a.品切回数 > 0)
    dates = sorted(d.date.unique())
    di = {x: i for i, x in enumerate(dates)}
    g = a.groupby(k + ['date'], sort=False).agg(
        b=('仕入数', 'sum'), s=('販売数', 'sum'), w=('廃棄数', 'sum'), so=('so', 'min'),
        st=('在庫数', lambda v: v.sum(min_count=1)), y=('販売高', 'sum'), wy=('廃棄高', 'sum'), g=('荒利益高', 'sum'),
        iv=('仕入売価', 'sum')).reset_index()
    price = a[a.単価 > 0].groupby(k).単価.median()
    chain = a[a.単価 > 0].groupby('商品名').単価.median()
    rows = []
    for key, x in g.sort_values('date').groupby(k, sort=False):
        flat = []
        x = x.assign(dc=estimate_discount(x, chain.get(key[-1], np.nan)))
        for r in x.itertuples():
            flat.append([di[r.date], int(r.b), int(r.s), int(r.w), -1 if pd.isna(r.so) else int(r.so),
                         None if pd.isna(r.st) else int(r.st), int(r.y), int(r.wy), int(r.g), int(r.dc)])
        p = price.get(key, np.nan)
        rows.append([STORES.index(key[0]), *key[1:], None if pd.isna(p) else round(float(p)), flat])
    return {'dates': [pd.Timestamp(x).strftime('%Y-%m-%d') for x in dates], 'cols': DAILY_COLS,
            'item_cols': ['店舗', 'DIV名', 'DEPT名', 'CLASS名', 'SUBCLASS名', '報告カテゴリ', '商品名', '標準売価', '明細'], 'rows': rows}


def build_quality(d):
    """データ品質の点検結果（画面の「データの信頼性」に表示）。"""
    act = d[(d[['仕入数', '販売数', '廃棄数']].sum(axis=1) > 0) | (d.品切回数 > 0)]
    key = ['店舗名', 'CLASS名', 'SUBCLASS名', '商品名', 'date']
    return {
        '読込行数': int(len(d)), '実績のある行数': int(len(act)),
        '同じ店・日・商品で2行に分かれていた件数': int(act.duplicated(key).sum()),
        '完全に同じ内容の空行': int(d.duplicated().sum()),
        '販売数・仕入数・廃棄数のマイナス': int((act[['仕入数', '販売数', '廃棄数']] < 0).any(axis=1).sum()),
        '在庫数のマイナス': int((act.在庫数 < 0).sum()),
        '在庫数の空欄（品切れ日）': int((act.在庫数.isna() & (act.品切回数 > 0)).sum()),
        '在庫数の空欄（品切れなし）': int((act.在庫数.isna() & (act.品切回数 == 0)).sum()),
        '販売0で品切れの行': int(((act.品切回数 > 0) & (act.販売数 == 0)).sum()),
        '荒利益高がマイナスの行': int((act.荒利益高 < 0).sum()),
    }


def build_cat_store(d, nd):
    c = d[d.報告カテゴリ.notna()]
    total_label = f'{int(nd.sum())}日計'
    cols = ['販売高', '販売数', '廃棄数', '廃棄高', '荒利益高']
    frames = []
    for st_label, sub in [('4店合計', c)] + [(s, c[c.店舗名 == s]) for s in STORES]:
        g = sub.groupby(['期間', '報告カテゴリ'])[cols].sum()
        a = sub.groupby('報告カテゴリ')[cols].sum()
        a['期間'] = total_label
        g = pd.concat([g.reset_index(), a.reset_index()], ignore_index=True)
        g['店舗名'] = st_label
        frames.append(g)
    g = pd.concat(frames, ignore_index=True)
    days = dict(nd)
    days[total_label] = int(nd.sum())
    g['日数'] = g.期間.map(days)
    g['日販売高'] = g.販売高 / g.日数
    den = g.販売数 + g.廃棄数
    g['販売率'] = g.販売数 / den.replace(0, np.nan) * 100
    g['廃棄率'] = g.廃棄数 / den.replace(0, np.nan) * 100
    g['粗利率'] = g.荒利益高 / g.販売高.replace(0, np.nan) * 100
    key = g.set_index(['店舗名', '報告カテゴリ', '期間'])
    rows = []
    for r in g.itertuples():
        def pick(p, col):
            try:
                return key.loc[(r.店舗名, r.報告カテゴリ, p), col]
            except KeyError:
                return np.nan
        a, b = pick(PREV, '日販売高'), pick(CUR, '日販売高')
        wa, wb = pick(PREV, '廃棄率'), pick(CUR, '廃棄率')
        rows.append({
            'id': f"{r.店舗名}|{r.期間}|{r.報告カテゴリ}", '店舗名': r.店舗名, '期間': r.期間, 'カテゴリ': r.報告カテゴリ,
            '並び順': CATEGORIES.index(r.報告カテゴリ) + 1, '販売高': r0(r.販売高), '1日販売高': r0(r.日販売高),
            '販売数': r0(r.販売数), '販売率': r0(r.販売率, 1), '廃棄率': r0(r.廃棄率, 1), '廃棄数': r0(r.廃棄数),
            '廃棄高': r0(r.廃棄高), '粗利率': r0(r.粗利率, 1),
            '販売高前週比': r0((b / a - 1) * 100, 1) if a and not pd.isna(a) else None,
            '廃棄率前週差': r0(wb - wa, 1) if not (pd.isna(wa) or pd.isna(wb)) else None,
        })
    order = {s: i for i, s in enumerate(['4店合計'] + STORES)}
    porder = {p: i for i, p in enumerate([total_label] + [p for p, _, _ in PERIODS])}
    rows.sort(key=lambda x: (order[x['店舗名']], porder[x['期間']], x['並び順']))
    return rows


def top_dow(x, col):
    s = x[x[col] > 0].groupby('曜日').size()
    return '' if s.empty else '・'.join([w for w in DOW if w in s.index and s[w] == s.max()])


def judge_items(d):
    k = ['店舗名', 'DEPT名', 'CLASS名', '商品名']
    g = d.groupby(k).agg(仕入=('仕入数', 'sum'), 販売=('販売数', 'sum'), 廃棄=('廃棄数', 'sum'), 廃棄高=('廃棄高', 'sum'),
                         販売高=('販売高', 'sum'), 粗利=('荒利益高', 'sum'), 発注日=('発注日', 'sum'),
                         早期品切=('早期品切', 'sum'), 品切中央=('soT', 'median'))
    for tag, p in [('W1', PREV), ('W2', CUR)]:
        w = d[d.期間 == p].groupby(k).agg(**{f'廃棄{tag}': ('廃棄数', 'sum'), f'早期{tag}': ('早期品切', 'sum')})
        g = g.join(w)
    g = g.fillna({c: 0 for c in ['廃棄W1', '早期W1', '廃棄W2', '早期W2']})
    wd = d.groupby(k)[['曜日', '廃棄数']].apply(lambda x: top_dow(x, '廃棄数')).rename('廃棄曜日')
    sd = d.groupby(k)[['曜日', '早期品切']].apply(lambda x: top_dow(x, '早期品切')).rename('品切曜日')
    g = g.join(wd).join(sd).reset_index()
    g = g[g.発注日 >= MIN_ORDER_DAYS].copy()
    g['廃棄率'] = g.廃棄 / g.仕入.replace(0, np.nan)
    g['早期率'] = g.早期品切 / g.発注日
    g['単価'] = g.販売高 / g.販売.replace(0, np.nan)
    g['日平均仕入'] = g.仕入 / g.発注日
    g['日平均廃棄'] = g.廃棄 / g.発注日
    base = (g.廃棄率 >= WASTE_RATE) & (g.廃棄高 >= WASTE_YEN)
    W = g[base & (g.早期率 < WASTE_EARLY_RATE)].sort_values('廃棄高', ascending=False)
    M = g[base & (g.早期率 >= WASTE_EARLY_RATE)].sort_values('廃棄高', ascending=False)
    C = g[(g.早期率 >= CHANCE_EARLY_RATE) & (g.廃棄率.fillna(0) <= CHANCE_MAX_WASTE)].copy()
    C['機会売上'] = C.早期品切 * C.単価
    C['機会粗利'] = C.機会売上 * (C.粗利 / C.販売高)
    C = C.sort_values('機会売上', ascending=False)

    def wact(r):
        if r.日平均廃棄 >= 1:
            return f"1日 −{int(round(r.日平均廃棄))}個"
        if r.日平均仕入 <= 2.3:
            return f"{r.廃棄曜日}曜は−1個（最低数で余る）"
        return f"{r.廃棄曜日}曜から −1個"

    w_rows = [{'id': f"{r.店舗名}|{r.商品名}", '店舗名': r.店舗名, 'カテゴリ': r.CLASS名, '商品名': r.商品名,
               '仕入': int(r.仕入), '廃棄': int(r.廃棄), '廃棄率': r0(r.廃棄率 * 100, 1), '廃棄高': int(r.廃棄高),
               '粗利': int(r.粗利), '発注日数': int(r.発注日), '1日平均仕入': r0(r.日平均仕入, 1),
               '12/1-6廃棄': int(r.廃棄W1), '12/7-13廃棄': int(r.廃棄W2), '廃棄が多い曜日': r.廃棄曜日,
               '推奨アクション': wact(r)} for r in W.itertuples()]
    m_rows = [{'id': f"{r.店舗名}|{r.商品名}", '店舗名': r.店舗名, 'カテゴリ': r.CLASS名, '商品名': r.商品名,
               '廃棄': int(r.廃棄), '廃棄率': r0(r.廃棄率 * 100, 1), '廃棄高': int(r.廃棄高), '早期品切日': int(r.早期品切),
               '発注日数': int(r.発注日), '廃棄が多い曜日': r.廃棄曜日, '品切が多い曜日': r.品切曜日,
               '推奨アクション': f"総量維持。{r.廃棄曜日}曜−1・{r.品切曜日}曜+1"} for r in M.itertuples()]
    c_rows = []
    for r in C.itertuples():
        base_n = max(2, int(round(r.日平均仕入)))
        c_rows.append({'id': f"{r.店舗名}|{r.商品名}", '店舗名': r.店舗名, 'カテゴリ': r.CLASS名, '商品名': r.商品名,
                       '仕入': int(r.仕入), '販売': int(r.販売), '廃棄': int(r.廃棄), '発注日数': int(r.発注日),
                       '早期品切日': int(r.早期品切), '早期品切率': r0(r.早期率 * 100, 0), '品切時刻中央': hm(r.品切中央),
                       '1日平均仕入': r0(r.日平均仕入, 1), '12/1-6早期品切': int(r.早期W1),
                       '12/7-13早期品切': int(r.早期W2), '単価': r0(r.単価), '機会売上': r0(r.機会売上),
                       '機会粗利': r0(r.機会粗利), '推奨アクション': f"1日 +1個（{base_n}→{base_n + 1}）"})
    cc = C.groupby('商品名').agg(店舗数=('店舗名', 'nunique'), 店舗=('店舗名', lambda s: '、'.join(s)),
                               早期品切日=('早期品切', 'sum'), 機会売上=('機会売上', 'sum'),
                               カテゴリ=('CLASS名', 'first')).reset_index()
    cc = cc[cc.店舗数 >= CHAIN_MIN_STORES].sort_values(['店舗数', '機会売上'], ascending=False)
    cc_rows = [{'商品名': r.商品名, 'カテゴリ': r.カテゴリ, '店舗数': int(r.店舗数), '店舗': r.店舗,
                '早期品切日': int(r.早期品切日), '機会売上': r0(r.機会売上)} for r in cc.itertuples()]
    return w_rows, m_rows, c_rows, cc_rows


PBKDF2_ITER = 1_000_000


def write_encrypted(path, data, password):
    """データを gzip → AES-256-GCM（鍵は PBKDF2-SHA256）で暗号化して JS として書き出す。

    ブラウザ側は report/index.html が WebCrypto で同じ手順を逆にたどって復号する。
    """
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    from cryptography.hazmat.primitives import hashes
    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=PBKDF2_ITER).derive(password.encode('utf-8'))
    raw = gzip.compress(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8'), mtime=0)
    ct = AESGCM(key).encrypt(iv, raw, None)
    b64 = lambda b: base64.b64encode(b).decode('ascii')
    blob = {'v': 1, 'kdf': 'PBKDF2-SHA256', 'iter': PBKDF2_ITER, 'salt': b64(salt), 'iv': b64(iv), 'ct': b64(ct)}
    path.write_text('window.AICO_ENC = ' + json.dumps(blob) + ';\n', encoding='ascii')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('csv', nargs='+', help='元の単品CSV（cp932）')
    ap.add_argument('--out', default=str(Path(__file__).resolve().parent.parent / 'report' / 'data'))
    ap.add_argument('--password', default=os.environ.get('AICO_PASSWORD'),
                    help='ダッシュボードのパスワード（環境変数 AICO_PASSWORD でも可）。指定すると暗号化した data.enc.js を出力')
    a = ap.parse_args()
    d = load(a.csv)
    label = ', '.join(Path(p).name for p in a.csv)
    data = build(d, label)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for name, rows in data.items():
        if name in ('items', 'meta', 'days', 'daily', 'quality'):
            (out / f'{name}.json').write_text(json.dumps(rows, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            continue
        (out / f'{name}.json').write_text(json.dumps({'rows': rows, 'input': label}, ensure_ascii=False, indent=1),
                                          encoding='utf-8')
    (out / 'data.js').write_text('window.AICO_DATA = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':'))
                                 + ';\n', encoding='utf-8')
    if a.password:
        # 画面が使うものだけを暗号化して渡す（集計済みの表は画面側で明細から計算できるので含めない）
        write_encrypted(out / 'data.enc.js', {k: data[k] for k in ('meta', 'days', 'daily', 'quality')}, a.password)
        print('data.enc.js を暗号化して出力しました（公開してよいのはこのファイルだけです）')
    else:
        print('注意: --password を指定していないため data.enc.js は更新していません')
    for k, v in data.items():
        n = len(v['rows']) if isinstance(v, dict) and 'rows' in v else len(v)
        print(f'{k:14s} {n:5d} 行')


if __name__ == '__main__':
    main()
