/* 従来からある分析機能：集計の土台、条件抽出（発注増・減・曜日調整）、分類別、推移、曜日ヒートマップ、天気 */
window.AICO_ANALYSIS = (A) => {
  'use strict';
  const U = window.AICO_UI, E = window.AICO_ENGINE, {f, h, $} = U, div = E.div, DOW = E.DOW;
  const {META, ctx, STORES, sh, ST} = A, ITEMS = ctx.items, PERIODS = META.periods, N = ctx.N;
  const PR = PERIODS.map((p) => { const a = ctx.dates.findIndex((d) => d >= p['開始']); let b = ctx.dates.length; while (b > 0 && ctx.dates[b - 1] > p['終了']) b--; return [a, b]; });
  const CUR = PERIODS.findIndex((p) => p['期間'] === META.cur), PREV = PERIODS.findIndex((p) => p['期間'] === META.prev);
  const LV = [['cat', 'カテゴリ'], ['div', 'DIV'], ['dept', 'DEPT'], ['cls', 'CLASS'], ['scl', 'SUBCLASS']], LVN = Object.fromEntries(LV);
  const PARENT = {cat: 'dept', div: null, dept: 'div', cls: 'dept', scl: 'cls'};
  const DAYS = A.D.days.rows.map((r) => Object.fromEntries(A.D.days.cols.map((c, i) => [c, r[i]])));
  const KEYS = ['仕入数', '販売数', '廃棄数', '廃棄高', '販売高', '荒利益高', '発注日', '早期品切', '昼前品切', '品切日', '廃棄日'];

  // ---- 判定基準（初期値＝集計スクリプトと同じ） ----
  const T0 = META.thresholds;
  const DEF = {min_order_days: T0.min_order_days, early_hour: T0.early_soldout_min / 60, lunch_hour: T0.lunch_peak_min / 60, chance_early_rate: T0.chance_early_rate * 100, chance_max_waste: T0.chance_max_waste * 100,
    waste_rate: T0.waste_rate * 100, waste_yen: T0.waste_yen, waste_early_rate: T0.waste_early_rate * 100, cont_days: 5, cont_rate: 25, chain_min_stores: T0.chain_min_stores, dow_min_days: 3};
  let SET = Object.assign({}, DEF, U.store.get('aico-settings', {}));
  const isDefault = () => Object.keys(DEF).every((k) => +SET[k] === +DEF[k]);

  // ---- 単品ごとの合計・期間別・曜日別 ----
  const stat = (D) => {
    const o = Object.fromEntries(KEYS.map((k) => [k, 0]));
    for (const d of D) {
      o['仕入数'] += d.b; o['販売数'] += d.s; o['廃棄数'] += d.w; o['廃棄高'] += d.wy; o['販売高'] += d.y; o['荒利益高'] += d.g;
      if (d.b > 0) o['発注日']++; if (d.w > 0) o['廃棄日']++;
      if (d.t != null && d.s > 0) { o['品切日']++; if (d.t < SET.early_hour * 60) o['早期品切']++; if (d.t < SET.lunch_hour * 60) o['昼前品切']++; }
    }
    return o;
  };
  function judge() {
    const S = SET;
    for (const x of ITEMS) {
      x.T = stat(x.D); x.PS = PR.map(([a, b]) => stat(x.D.slice(a, b))); x.DW = Array.from({length: 7}, (_, w) => stat(x.D.filter((d) => d.dow === w)));
      const t = x.T, od = t['発注日'];
      x.med = E.median(x.D.filter((d) => d.t != null).map((d) => d.t));
      x.wasteRate = div(t['廃棄数'], t['仕入数']); x.earlyRate = div(t['早期品切'], od) ?? 0; x.lunchRate = div(t['昼前品切'], od) ?? 0; x.wasteDayRate = div(t['廃棄日'], od) ?? 0;
      x.opp = (div(t['販売高'], t['販売数']) || 0) * t['早期品切'];   // 従来の機会損失（早期品切日×1個×単価の上限）
      x.curWaste = x.PS[CUR]['廃棄数']; x.prevWaste = x.PS[PREV]['廃棄数']; x.curEarly = x.PS[CUR]['早期品切']; x.prevEarly = x.PS[PREV]['早期品切'];
      x.jt = 'keep'; x.js = '';
      if (od >= S.min_order_days) {
        const hit = x.wasteRate != null && x.wasteRate >= S.waste_rate / 100 && t['廃棄高'] >= S.waste_yen, e = x.earlyRate, we = S.waste_early_rate / 100;
        if (e >= S.chance_early_rate / 100 && (x.wasteRate ?? 0) <= S.chance_max_waste / 100) x.jt = 'inc';
        else if (hit && e < we) { x.jt = 'dec'; x.js = 'main'; } else if (hit) x.jt = 'dow';
        else if (t['廃棄日'] >= S.cont_days && x.wasteDayRate >= S.cont_rate / 100 && e < we) { x.jt = 'dec'; x.js = 'cont'; }
      }
      x.endedP = x.PS[CUR]['発注日'] === 0;
    }
  }
  judge();

  // ---- 範囲・集計 ----
  const inCat = (x) => !ST.cat || x[ST.lv] === ST.cat;
  const inScope = (x) => (!ST.store || x.st === ST.store) && inCat(x);
  const scope = () => ITEMS.filter(inScope);
  const range = (p) => p === 'all' ? [0, N] : PR[p];
  const cmp = () => { if (ST.per === 'all') return [CUR, PREV]; return [+ST.per, +ST.per > 0 ? +ST.per - 1 : null]; };
  /** 日の範囲 [a,b) の合計。率は必ず合計どうしの割り算（単純平均しない） */
  function agg(items, a, b) {
    const o = {days: b - a, s: 0, w: 0, b: 0, y: 0, wy: 0, g: 0, dc: 0, cost: 0, ly: [0, 0, 0], lg: [0, 0, 0], early: 0, od: 0};
    for (const x of items) for (let i = a; i < b; i++) {
      const d = x.D[i]; if (!d.row) continue;
      o.s += d.s; o.w += d.w; o.b += d.b; o.y += d.y; o.wy += d.wy; o.g += d.g; o.dc += d.dc; o.cost += d.w * x.cost;
      if (d.b > 0) o.od++; if (d.t != null && d.t < SET.early_hour * 60 && d.s > 0) o.early++;
      if (d.lost && d.t != null) for (let k = 0; k < 3; k++) { o.ly[k] += d.lost[k] * x.price; o.lg[k] += d.lost[k] * Math.max(0, x.margin); }
    }
    const D = o.days || 1;
    Object.assign(o, {yd: o.y / D, gd: o.g / D, wd: o.wy / D, cd: o.cost / D, lyd: o.ly.map((v) => v / D), lgd: o.lg.map((v) => v / D), wr: div(o.w, o.s + o.w), sr: div(o.s, o.s + o.w), gr: div(o.g, o.y), dcd: o.dc / D, bai: o.dc + o.wy, bd: (o.dc + o.wy) / D, br: div(o.dc + o.wy, o.y + o.dc), dr: div(o.dc, o.y + o.dc)});
    return o;
  }
  const aggP = (items, p) => agg(items, ...range(p));
  function cust(p, pred, st = ST.store) {
    const [a, b] = range(p), lo = ctx.dates[a], hi = ctx.dates[b - 1];
    const ds = DAYS.filter((d) => (!st || d['店舗名'] === st) && d['日付'] >= lo && d['日付'] <= hi && d['客数'] != null && (!pred || pred(d))), t = (k) => E.sum(ds.map((d) => d[k])), days = new Set(ds.map((d) => d['日付'])).size;
    return {n: t('客数'), days, sd: ds.length, perDay: div(t('客数'), days), perSD: div(t('客数'), ds.length), y: t('販売高'), wy: t('廃棄高'), s: t('販売数'), w: t('廃棄数')};
  }
  function groupsOf(lv, items) {
    if (lv === 'cat') { const s = new Set(items.map((x) => x.cat)); return META.categories.filter((c) => s.has(c)); }
    const m = new Map(); items.forEach((x) => m.set(x[lv], (m.get(x[lv]) || 0) + x.T['販売高'])); return [...m].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  }
  const catLabel = () => ST.cat ? (ST.lv === 'cat' ? ST.cat : `${LVN[ST.lv]} ${ST.cat}`) : '';
  const total = `${N}日間（${f.md(ctx.dates[0])}〜${f.md(ctx.dates[N - 1])}）`;
  const perLabel = (p) => p === 'all' ? total : PERIODS[p]['期間'];

  // ---- 店舗別の推移 ----
  const COLOR = {'豊中服部元町一丁目': '#2563eb', '新御堂筋上新田': '#c2410c', '吹田青山台三丁目': '#0f9d76', '吹田豊津中学校前': '#a16207'};
  const MET = [['wr', '廃棄率', (o) => o.wr, f.pct, (v) => (v * 100).toFixed(1).replace(/\.0$/, '') + '%'], ['w', '廃棄高', (o) => o.wd, f.yen], ['s', '販売高', (o) => o.yd, f.yen], ['g', '荒利益高', (o) => o.gd, f.yen],
    ['gr', '荒利益率', (o) => o.gr, f.pct, (v) => (v * 100).toFixed(1).replace(/\.0$/, '') + '%'], ['l', '機会損失推定額', (o) => o.lyd[1], f.yen], ['c', '客数', null, (v) => f.n0(v) + '人']];
  const TR = {m: 'wr', u: 'ma'};
  function trend() {
    const box = h('div.panel'); box.id = 'trendPanel';
    const draw = () => {
      const M = MET.find((x) => x[0] === TR.m), us = TR.u === 'per' ? PR : Array.from({length: TR.u === 'ma' ? Math.max(1, N - 6) : N}, (_, i) => [i, i + (TR.u === 'ma' ? 7 : 1)]);
      const xs = TR.u === 'per' ? PERIODS.map((p) => p['期間']) : us.map(([, b]) => f.md(ctx.dates[b - 1]) + (TR.u === 'day' ? `(${DOW[E.dowOf(ctx.dates[b - 1])]})` : ''));
      const series = STORES.map((st) => { const its = ITEMS.filter((x) => x.st === st && inCat(x));
        const cs = DAYS.filter((d) => d['店舗名'] === st);
        return {st, name: sh(st), color: COLOR[st] || '#64748b', bold: ST.store === st, dim: ST.store && ST.store !== st, v: us.map(([a, b]) => TR.m === 'c' ? E.sum(cs.filter((d) => d['日付'] >= ctx.dates[a] && d['日付'] <= ctx.dates[b - 1]).map((d) => d['客数'])) / (b - a) : M[2](agg(its, a, b)))}; });
      const ch = h('div.chart'); U.lazy(ch, () => U.line(ch, {xs, series, fmt: M[3], tick: M[4], title: `店舗別の${M[1]}の推移`}));
      U.put(box, h('div.stack', U.chips(MET.map((x) => [x[0], x[1]]), TR.m, (k) => { TR.m = k; draw(); }, '指標'), U.chips([['ma', '7日平均'], ['day', '日別'], ['per', '期間別']], TR.u, (k) => { TR.u = k; draw(); }, '単位'),
        h('div.lg', series.map((q) => h('span', U.dot(q.color), q.name))), ch, h('p.small.muted', `金額は1日平均。分類の選択を反映${TR.m === 'c' ? 'しません（客数は店舗全体で、AICO以外の客も含みます）' : 'しています'}。`),
        h('details', h('summary', '数値の表'), U.table([['日付・期間', 'l'], ...series.map((q) => [q.name])], xs.map((x, i) => h('tr', h('td.l', x), series.map((q) => h('td.n', M[3](q.v[i])))))))));
    };
    draw(); return box;
  }

  // ---- 曜日ヒートマップ・天気 ----
  function heat() {
    const sc = scope(), cols = [...DOW].map((d, w) => {
      const days = ctx.dates.filter((_, i) => E.dowOf(ctx.dates[i]) === w).length, k = (n) => E.sum(sc.map((x) => x.DW[w][n])), K = cust('all', (q) => q['曜日'] === d);
      const plus = sc.filter((x) => x.rec.plan[w] !== 'skip' && x.rec.plan[w] > 0).length, minus = sc.filter((x) => x.rec.plan[w] === 'skip' || x.rec.plan[w] < 0).length;
      return {d, days, cust: K.perDay, sales: k('販売数') / days, buy: k('仕入数') / days, g: k('荒利益高') / days, waste: k('廃棄数') / days, wy: k('廃棄高') / days, early: div(k('早期品切'), k('発注日')), sk: div(k('販売数'), K.n / 1000), wk: div(k('廃棄数'), K.n / 1000), plus, minus};
    });
    const e = [h('div'), cols.map((c) => h('div.h', c.d))];
    const row = (lb, k, fm, rgb) => { const v = cols.map((c) => c[k]).filter(U.ok), mx = Math.max(...v), mn = Math.min(...v); e.push(h('div.rl', lb), cols.map((c) => h('div', {style: mx > mn && U.ok(c[k]) ? `background:rgba(${rgb},${(0.06 + 0.36 * (c[k] - mn) / (mx - mn)).toFixed(2)})` : null}, U.ok(c[k]) ? fm(c[k]) : '—'))); };
    const k = (v) => v >= 1000 ? (v / 1000).toFixed(1) + '千' : f.n0(v), B = '37,99,235', R = '217,72,15';
    row('平均客数/日', 'cust', k, B); row('平均販売数/日', 'sales', k, B); row('平均仕入数/日', 'buy', k, B); row('荒利益高/日', 'g', (v) => '¥' + k(v), B); row('廃棄数/日', 'waste', (v) => v >= 100 ? f.n0(v) : f.n1(v), R); row('廃棄高/日', 'wy', (v) => '¥' + k(v), R);
    row('17時前品切れ頻度', 'early', (v) => f.pct(v, 0), R); row('客千人あたり販売', 'sk', f.n0, B); row('客千人あたり廃棄', 'wk', f.n1, R);
    e.push(h('div.rl', '増減の提案（品数）'), cols.map((c) => h('div', c.plus ? h('b', {style: 'color:var(--inc)'}, `＋${c.plus}`) : null, c.plus && c.minus ? h('br') : null, c.minus ? h('b', {style: 'color:var(--dec)'}, `−${c.minus}`) : null, !c.plus && !c.minus ? h('span.muted', '0') : null)));
    e.push(h('div.rl', 'データ日数'), cols.map((c) => h('div.muted', c.days + '日')));
    return h('div.panel', h('div.hm', e));
  }
  function weather() {
    const temps = [...new Map(DAYS.map((d) => [d['日付'], d['最高気温']])).values()].filter(U.ok).sort((a, b) => a - b), med = temps[temps.length >> 1], base = cust('all');
    const g = [['雨なし（0mm）', (d) => d['降水量'] === 0], ['雨（1mm以上）', (d) => d['降水量'] >= 1], [`最高気温 ${med}℃未満`, (d) => d['最高気温'] < med], [`最高気温 ${med}℃以上`, (d) => d['最高気温'] >= med]];
    const cell = (v, ref, fm) => h('td.n', fm(v), h('div.small.muted', f.spct(div(v - ref, ref))));
    return h('div.stack', U.table([['条件', 'l'], ['日数'], ['客数/店・日'], ['客1人あたり販売高'], ['廃棄高/店・日'], ['廃棄率']], g.map(([lb, p]) => { const K = cust('all', p); return h('tr', h('td.l', lb), h('td.n', K.days + '日'), cell(K.perSD, base.perSD, f.n0), cell(div(K.y, K.n), div(base.y, base.n), f.yen), cell(div(K.wy, K.sd), div(base.wy, base.sd), f.yen), h('td.n', f.pct(div(K.w, K.s + K.w)))); })),
      h('p.small.muted', '下段は全日平均との差。店舗合計のデータのため、分類の選択は反映されません。日数が少なく、曜日の影響も混ざるため目安です。'));
  }

  // ---- 分類別 ----
  function category() {
    const lv = ST.glv, drill = ST.cat && ST.lv !== lv, base = ITEMS.filter((x) => (!ST.store || x.st === ST.store) && (!drill || inCat(x))), [ci, pj] = cmp();
    const rows = groupsOf(lv, base).map((c) => { const its = base.filter((x) => x[lv] === c), a = aggP(its, ST.per), C = aggP(its, ci), P = pj == null ? null : aggP(its, pj), p = PARENT[lv];
      const cnt = (t) => its.filter((x) => x.rec.type === t).length;
      return {c, a, par: p ? [...new Set(its.map((x) => x[p]))].join('・') : '', dy: P && div(C.yd - P.yd, P.yd), dg: P && div(C.gd - P.gd, Math.abs(P.gd)), dw: P && U.ok(C.wr) && U.ok(P.wr) ? C.wr - P.wr : null, i: cnt('inc'), d: cnt('dec'), w: cnt('dow')}; });
    const to = (c) => { ST.lv = lv; ST.cat = c; A.go('items'); };
    const tone = (v, good) => !U.ok(v) || Math.abs(v) < 0.003 ? '' : (v > 0) === good ? 'good' : 'bad', top = rows.slice().sort((a, b) => b.a.wy - a.a.wy).slice(0, 12);
    return h('div.stack', h('div', {id: 'lvTabs'}, U.chips(LV, lv, (k) => { ST.glv = k; A.render(); }, '集計の単位')),
      h('div.panel', h('h3', `${LVN[lv]}別 廃棄高（${perLabel(ST.per)}、上位${top.length}件）`), U.rank(top.map((r) => ({name: r.c, v: r.a.wy, r, color: r.a.wr >= 0.08 ? '#c2410c' : '#64748b'})), (v, r) => `${f.yen(v)}（${f.pct(r.r.a.wr)}）`, null, (r) => to(r.name)), h('p.small.muted', '橙は廃棄率8%以上。押すとその分類の商品一覧へ')),
      h('div', {id: 'catTable'}, U.table([[LVN[lv], 'l'], ['1日販売高'], ['前週比'], ['1日荒利益高'], ['前週比'], ['荒利益率'], ['廃棄率'], ['前週差'], ['廃棄高'], ['廃棄の原価'], ['推定値引額'], ['売変III率'], ['機会損失推定（荒利）'], ['増／減／振替']], rows.map((r) => h('tr', h('td.l', h('button.nm', {type: 'button', onclick: () => to(r.c)}, r.c), r.par ? h('div.meta', r.par) : null),
        h('td.n', f.yen(r.a.yd)), h('td.n', {class: tone(r.dy, true)}, f.spct(r.dy)), h('td.n', f.yen(r.a.gd)), h('td.n', {class: tone(r.dg, true)}, f.spct(r.dg)), h('td.n', f.pct(r.a.gr)), h('td.n', {class: r.a.wr >= 0.08 ? 'bad' : ''}, f.pct(r.a.wr)), h('td.n', {class: tone(r.dw, false)}, f.spt(r.dw)), h('td.n', f.yen(r.a.wy)), h('td.n', f.yen(r.a.cost)), h('td.n', f.yen(r.a.dc)), h('td.n', f.pct(r.a.br)), h('td.n', f.yen(r.a.lg[1])), h('td.n', `${r.i}／${r.d}／${r.w}`))))));
  }

  // ---- 複数店舗で共通する商品 ----
  function chain(fn, val) {
    const by = new Map(); ITEMS.filter(inCat).forEach((x) => { if (fn(x)) { if (!by.has(x.name)) by.set(x.name, []); by.get(x.name).push(x); } });
    return [...by].filter(([, g]) => g.length >= 2).map(([name, g]) => ({name, g, v: E.sum(g.map(val))})).sort((a, b) => b.g.length - a.g.length || b.v - a.v);
  }

  // ---- 条件抽出リスト（従来の判定） ----
  const LF = {k: 'inc', kind: '', sort: 'val', q: '', lim: 30};
  function legacy() {
    const box = h('div.stack'); box.id = 'legacy';
    const draw = () => {
      const kinds = {inc: '早い品切れが多い', dec: '廃棄が多い', dow: '廃棄も品切れも多い'}, sc = scope();
      let r = sc.filter((x) => x.jt === LF.k && (LF.k !== 'dec' || !LF.kind || (LF.kind === 'ended' ? x.endedP : !x.endedP && x.js === LF.kind)));
      const val = {inc: (x) => x.opp, dec: (x) => x.T['廃棄高'], dow: (x) => x.T['廃棄高'] + x.opp}[LF.k];
      const by = {val, rate: (x) => LF.k === 'inc' ? x.earlyRate : x.wasteRate ?? 0, freq: (x) => LF.k === 'inc' ? x.T['昼前品切'] : x.T['廃棄日'], cost: (x) => LF.k === 'inc' ? x.lostGross[1] : x.wasteCost, time: (x) => -(x.med ?? 9999)}[LF.sort] || val;
      r = r.slice().sort((a, b) => (LF.k === 'dec' ? a.endedP - b.endedP : 0) || by(b) - by(a));
      const n = Object.fromEntries(Object.keys(kinds).map((k) => [k, sc.filter((x) => x.jt === k).length]));
      U.put(box, h('p.note', `条件（⚙ 判定基準で変更可）に当てはまる商品をそのまま一覧にしたもので、発注数の推奨ではありません。推奨は右の「推奨」欄（荒利益で検証した結果）を見てください。${isDefault() ? '' : '現在、判定基準を変更中です。'}`),
        U.chips(Object.keys(kinds).map((k) => [k, `${kinds[k]} ${n[k]}`]), LF.k, (k) => { LF.k = k; LF.kind = ''; LF.lim = 30; draw(); }, '抽出条件'),
        h('div.row', LF.k === 'dec' ? U.chips([['', 'すべて'], ['main', '通常'], ['cont', '継続廃棄'], ['ended', '販売終了・期間限定']], LF.kind, (k) => { LF.kind = k; draw(); }, '種類') : null,
          U.select(LF.k === 'inc' ? [['val', '従来の機会損失順'], ['cost', '機会損失推定額（荒利）順'], ['rate', '品切れ率順'], ['time', '品切れが早い順'], ['freq', '昼前品切れ順']] : [['val', '金額順'], ['cost', '廃棄の原価順'], ['rate', '廃棄率順'], ['freq', '廃棄日数順']], LF.sort, (v) => { LF.sort = v; draw(); }, '並び替え')),
        U.table([['商品', 'l'], ['店舗', 'l'], ['推奨', 'l'], ['発注日'], ['1日平均発注'], ['廃棄数（率）'], ['廃棄高'], ['17時前品切率'], ['昼前品切'], ['品切時刻 中央'], ['前週→直近 廃棄'], ['前週→直近 品切'], ['従来の機会損失（上限）'], ['荒利益高']], r.slice(0, LF.lim).map((x) => h('tr', h('td.w', A.nameBtn(x), h('div.meta', `${x.cls}${x.js === 'cont' ? '・継続廃棄' : ''}${x.endedP ? '・直近週の発注なし' : ''}`)), h('td.l', sh(x.st)), h('td.l', A.badge(x)),
          h('td.n', x.T['発注日']), h('td.n', f.n1(div(x.T['仕入数'], x.T['発注日']))), h('td.n', `${x.T['廃棄数']}（${f.pct(x.wasteRate, 0)}）`), h('td.n', f.yen(x.T['廃棄高'])), h('td.n', f.pct(x.earlyRate, 0)), h('td.n', x.T['昼前品切'] + '日'), h('td.n', f.hm(x.med)), h('td.n', `${x.prevWaste}→${x.curWaste}`), h('td.n', `${x.prevEarly}→${x.curEarly}`), h('td.n', f.yen(x.opp)), h('td.n', f.yen(x.T['荒利益高']))))),
        r.length > LF.lim ? U.btn(`もっと見る（残り${r.length - LF.lim}品）`, () => { LF.lim += 50; draw(); }, 'btn more') : null);
    };
    draw(); return box;
  }

  // ---- 判定基準の設定 ----
  function settings() {
    const dl = $('dlg'), F = [['共通', [['min_order_days', '最低発注日数', 1, 28, 1], ['early_hour', '「早い品切れ」とみなす時刻（時）', 6, 23, 1], ['lunch_hour', '「昼ピーク前」とみなす時刻（時）', 6, 17, 1], ['chain_min_stores', '共通商品とみなす店舗数', 2, 4, 1]]],
      ['早い品切れが多い', [['chance_early_rate', '17時前品切率 以上（%）', 0, 100, 5], ['chance_max_waste', '廃棄率 以下（%）', 0, 100, 1]]],
      ['廃棄が多い', [['waste_rate', '廃棄率 以上（%）', 0, 100, 1], ['waste_yen', '廃棄高 以上（円）', 0, 99999, 100], ['waste_early_rate', '17時前品切率の境目（%）', 0, 100, 5], ['cont_days', '継続廃棄：廃棄日数 以上', 1, 28, 1], ['cont_rate', '継続廃棄：廃棄日の割合 以上（%）', 0, 100, 5]]]];
    const inp = {}, fill = (v) => { for (const k in inp) inp[k].value = v[k]; };
    U.put(dl, h('div.dl', h('h2', '条件抽出の判定基準'), h('p.note', '「分析」の条件抽出リストと、早い品切れの集計に使う基準です。推奨発注（アクション）の計算には影響しません。変更はこのブラウザにだけ保存されます。'),
      F.map(([t, list]) => h('fieldset', h('legend', t), list.map(([k, lb, mn, mx, stp]) => h('label', lb, inp[k] = h('input', {type: 'number', name: k, min: mn, max: mx, step: stp}))))),
      h('div.row', {style: 'justify-content:flex-end'}, U.btn('初期値に戻す', () => fill(DEF), 'btn'), U.btn('閉じる', () => dl.close(), 'btn'), U.btn('保存して再計算', () => { const v = {}; for (const k in DEF) { const q = parseFloat(inp[k] ? inp[k].value : SET[k]); v[k] = isFinite(q) ? q : DEF[k]; } SET = v; U.store.set('aico-settings', SET); judge(); dl.close(); A.render(); }, 'btn.pri'))));
    fill(SET); dl.showModal();
  }
  return {PERIODS, PR, CUR, PREV, LV, LVN, DAYS, COLOR, agg, aggP, range, cmp, cust, inCat, inScope, scope, groupsOf, catLabel, perLabel, total, trend, heat, weather, category, chain, legacy, settings, judge, isDefault, get SET() { return SET; }};
};
