/* AICO単品 発注改善エンジン
 *
 * 画面（app.js）から独立した計算だけのモジュール。ブラウザでも Node（tests/）でも動く。
 * 入力は scripts/build_report_data.py の daily（店舗×単品×日の明細）。定義は docs/指標定義.md。
 *
 * 考え方
 *  - 荒利益高 = 販売高 −（販売数＋廃棄数）× 原価（元データで検証済み）。
 *    よって「あと1個売れる」= 売価−原価、「廃棄が1個減る」= 原価 の改善。売価ベースの廃棄高は使わない。
 *  - 発注を変えたときの効果は、過去の1日ごとの在庫の動きをなぞり直して（リプレイ）計算する。
 *    販売増と廃棄増減を1回の計算で同時に出すので、機会損失と廃棄削減の二重計上は起きない。
 *  - 品切れのうち、閉店時に在庫が残っている日は「途中で補充された」日。損失と断定せず、標準では0とする。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AICO_ENGINE = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DOW = '月火水木金土日';
  const PARAM = {
    window: 28,            // 推奨の計算に使う直近日数
    minOrderDays: 7,       // これ未満は「要確認」
    minDowDays: 3,         // 曜日別の提案に必要な、その曜日の発注日数
    dnWeeks: 2,            // 減らす対象は、直近何週続けて廃棄が出ているか
    maxUp: 3,              // 1回に増やす上限（個）
    minEvents: 2,          // 対象日のうち、品切れ／廃棄が実際に起きた日数の下限
    kappa: 4,              // 曜日別需要を全体平均へ寄せる強さ（日数換算）
    minGain: 100,          // この金額（期間合計・円）未満の改善は提案しない
    newDays: 14,           // 初めての発注からこの日数未満は新商品
    promoShare: 0.4,       // 値引き・特売で売れた日の割合がこれ以上なら注意
    earlyMin: 17 * 60,
    lostStd: 0.85,         // 標準：需要推定は品切れのない日の実績より約15%高めに出るため補正（engine.js の backtest と同じ直近2週で確認）
    lostLow: 0.5,          // 悲観：買えなかった客の半分は店内の別の商品を買ったとみなす
    zUp: 2, zDn: 2,        // 効果のばらつきを何σ分割り引くか（偶然の偏りで選ばないため）
    markLow: 0.5,          // 値引の増減：控えめに見るときの倍率（在庫との関連には、発注と無関係な要因も含まれうるため）
    chainStores: 3,        // 同じ日にこの店舗数以上で売れ、
    chainShare: 0.75,      // そのうちこの割合以上で値引があれば、全店セールの日とみなす
    markPrior: 20,         // 単品の値引の出やすさを分類の平均へ寄せる強さ（繰り越し在庫の販売数換算）
    groupMin: 5,           // まとめて減らす提案に必要な商品数
    groupGain: 300,        // まとめて減らす提案の最小の見込み（28日・円）
    halfLife: 14,          // 古い日の効果を割り引く半減期（日）。直近の実態を重く見る
  };
  const div = (a, b) => (b == null || b === 0 || a == null || !isFinite(a) || !isFinite(b)) ? null : a / b;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const dowOf = (iso) => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7;   // 月=0

  // 平均 lam のポアソン需要のうち、x 個までの追加在庫で売れる数の期待値（x は小数可）
  function expectedSold(x, lam) {
    if (x <= 0 || lam <= 0) return 0;
    let p = Math.exp(-lam), cdf = p, out = 0;
    for (let k = 1; k <= Math.ceil(x); k++) { out += Math.min(1, x - (k - 1)) * (1 - cdf); p *= lam / k; cdf += p; }
    return Math.min(out, x, lam);
  }

  /**
   * 値引のうち、繰り越し在庫に連動する割合（link）と、分類ごとの値引の出やすさを推定する。
   * link：同じ店舗×単品の中で「前日までの在庫を売った数」と「当日納品分を売った数」が多い日を比べ、値引額（定価の何個分か）の増え方の差から求める。
   * 日ごとの平均も引くので、全店セールの日の影響は除かれる。ただし関連を見ているだけで、因果を証明するものではない。
   */
  function markRate(items, from, P) {
    const R = [], g = {};
    items.forEach((it, i) => {
      if (!it.list) return;
      const o = g[it.cls] || (g[it.cls] = {old: 0, dc: 0});
      it.oldW = 0; it.markW = 0;
      it.D.slice(from).forEach((d) => {
        if (!(d.s > 0)) return;
        const w = Math.pow(0.5, (it.D.length - 1 - d.i) / P.halfLife), a = d.sale ? 0 : d.dc / it.list * d.old / d.s;   // その日の値引を、繰り越し分と当日分の販売数で按分
        it.oldW += w * d.old; it.markW += w * a; o.old += w * d.old; o.dc += w * a;
        if (!d.sale) R.push([i, d.i, d.old, d.s - d.old, d.dc / it.list]);
      });
    });
    const n = R.length, V = [2, 3, 4].map((k) => Float64Array.from(R, (r) => r[k])), ix = [0, 1].map((k) => Int32Array.from(R, (r) => r[k]));
    const center = (ix, m) => {   // ix ごとの平均を引く
      const c = new Float64Array(m); for (let j = 0; j < n; j++) c[ix[j]]++;
      for (const v of V) { const t = new Float64Array(m); for (let j = 0; j < n; j++) t[ix[j]] += v[j]; for (let j = 0; j < n; j++) v[j] -= t[ix[j]] / c[ix[j]]; }
    };
    let link = 0, bOld = null, bNew = null;
    if (n >= 200) {   // 件数が少ないと見分けられないので、値引は発注と無関係とみなす
      for (let q = 0; q < 6; q++) { center(ix[0], items.length); center(ix[1], items[0].D.length); }
      let a = 0, b = 0, c = 0, p = 0, q = 0;
      const [o, w, y] = V;
      for (let j = 0; j < n; j++) { a += o[j] * o[j]; b += o[j] * w[j]; c += w[j] * w[j]; p += o[j] * y[j]; q += w[j] * y[j]; }
      const det = a * c - b * b;
      if (det > 1e-6 * a * c) { bOld = (c * p - b * q) / det; bNew = (a * q - b * p) / det; if (bOld > 0) link = Math.max(0, Math.min(1, 1 - Math.max(0, bNew) / bOld)); }
    }
    // 1個あたりの値引（定価比）。単品の実績を、件数が少ないほど分類の平均へ寄せる
    const of = (it) => { const o = g[it.cls]; if (!o || !it.list) return 0; const c = div(o.dc, o.old) || 0; return link * (it.markW + P.markPrior * c) / (it.oldW + P.markPrior); };
    return {link, bOld, bNew, of};
  }

  /** 明細を展開し、単品ごとの原価・需要・日別の状態を作る */
  function prepare(daily, days, stores, opt) {
    const P = Object.assign({}, PARAM, opt);
    const dates = daily.dates, N = dates.length, dw = dates.map(dowOf);
    const from = Math.max(0, N - P.window), hasDc = !!daily.cols && daily.cols.includes('値引額');
    // 店舗×曜日の客数の比（曜日別需要の初期値）
    const custF = stores.map((s) => {
      const c = Array(7).fill(0), n = Array(7).fill(0);
      days.rows.forEach((r) => { const v = r[days.cols.indexOf('客数')]; if (r[0] === s && v != null) { const w = dowOf(r[1]); c[w] += v; n[w]++; } });
      const avg = div(sum(c), sum(n));
      return c.map((v, i) => (n[i] && avg ? v / n[i] / avg : 1));
    });
    const items = daily.rows.map((r, id) => {
      const it = {id, st: stores[r[0]], si: r[0], div: r[1], dept: r[2], cls: r[3], scl: r[4], cat: r[5], name: r[6], list: r[7]};
      it.key = it.st + '|' + it.name;
      const D = dates.map((date, i) => ({i, date, dow: dw[i], b: 0, s: 0, w: 0, t: null, stock: null, y: 0, wy: 0, g: 0, dc: 0, row: false}));
      for (const x of r[8]) { const d = D[x[0]]; d.b = x[1]; d.s = x[2]; d.w = x[3]; d.t = x[4] < 0 ? null : x[4]; d.stock = x[5]; d.y = x[6]; d.wy = x[7]; d.g = x[8]; d.dc = x[9] || 0; d.row = true; }
      // 閉店時在庫：空欄は「品切れ日なら0」「動きがなければ前日のまま」「それ以外は出入りから計算」
      let prev = 0;
      for (const d of D) {
        d.open = prev;
        if (d.stock != null) d.close = Math.max(0, d.stock);
        else if (d.t != null) d.close = 0;
        else d.close = Math.max(0, prev + d.b - d.s - d.w);
        d.out = d.t != null && d.close === 0;        // 品切れのまま閉店
        d.restock = d.t != null && d.close > 0;      // 品切れ後に補充された
        const lp = it.list ? it.list * d.s : null;
        d.promo = lp != null && d.s > 0 && (hasDc ? d.dc > (d.y + d.dc) * 0.05 : d.y < lp * 0.95);
        d.old = Math.min(d.open, d.s);               // 前日までの在庫から売れた数（先入れ先出しとみなす）
        prev = d.close;
      }
      it.D = D;
      return it;
    });
    // 分類（CLASS）ごとの、売れ残りが廃棄になる割合
    const hz = {};
    items.forEach((it) => { const h = hz[it.cls] || (hz[it.cls] = {w: 0, c: 0}); it.D.forEach((d) => { h.w += d.w; h.c += d.close; }); });
    // 分類ごとの原価率（単品で出せないときの代替）
    const cr = {};
    items.forEach((it) => { const h = cr[it.cls] || (cr[it.cls] = {y: 0, wy: 0, g: 0}); it.D.forEach((d) => { h.y += d.y; h.wy += d.wy; h.g += d.g; }); });
    // 同じ商品で実際に使われた最小の発注数（1個で発注できるかの手がかり）
    const lot = {};
    items.forEach((it) => it.D.forEach((d) => { if (d.b > 0) lot[it.name] = Math.min(lot[it.name] || 99, d.b); }));

    // 全店セールの日：同じ商品がほとんどの店で同時に値引されている日。発注とは無関係な値引として分ける
    const sd = new Map();
    items.forEach((it) => { let a = sd.get(it.name); if (!a) sd.set(it.name, a = dates.map(() => [0, 0])); it.D.forEach((d) => { if (d.s > 0) { a[d.i][0]++; if (d.dc > 0) a[d.i][1]++; } }); });
    items.forEach((it) => it.D.forEach((d) => { const [n, k] = sd.get(it.name)[d.i]; d.sale = d.dc > 0 && n >= P.chainStores && k >= n * P.chainShare; d.over = d.w > 0 || (d.dc > 0 && !d.sale && d.old > 0); }));
    const mk = markRate(items, from, P);
    for (const it of items) {
      const W = it.D.slice(from);
      it.from = from; it.W = W; it.lot = Math.min(2, lot[it.name] || 1);   // いつも4個の商品を3個にするのは可能とみなす。1個だけの発注は、実績のある商品に限る
      const tot = (k) => sum(W.map((d) => d[k]));
      it.sale = tot('s'); it.buy = tot('b'); it.waste = tot('w'); it.y = tot('y'); it.wy = tot('wy'); it.g = tot('g');
      // 原価：廃棄のない日の（販売高−荒利益高）÷販売数 の中央値。値引きの影響を受けない実額
      const cs = it.D.filter((d) => d.w === 0 && d.s > 0).map((d) => (d.y - d.g) / d.s);
      const ty = sum(it.D.map((d) => d.y)), tg = sum(it.D.map((d) => d.g)), tq = sum(it.D.map((d) => d.s + d.w));
      const all = div(ty - tg, tq);
      it.costKnown = cs.length > 0 || (all != null && all > 0);
      it.cost = cs.length ? median(cs) : all;
      if (it.cost == null || it.cost <= 0) { const h = cr[it.cls]; it.cost = (it.list || 0) * (div(h.y - h.g, h.y + h.wy) || 0.66); it.costKnown = false; }
      it.price = div(it.y, it.sale) ?? it.list ?? 0;        // 実際に売れた平均単価（値引き込み）
      it.margin = it.price - it.cost;
      it.wasteCost = it.waste * it.cost;                    // 廃棄による荒利益の減少（原価）
      it.orderDays = W.filter((d) => d.b > 0).length;
      it.saleDays = W.filter((d) => d.s > 0).length;
      it.wasteDays = W.filter((d) => d.w > 0).length;
      it.outDays = W.filter((d) => d.out).length;
      it.earlyOut = W.filter((d) => d.out && d.t < P.earlyMin).length;
      it.earlyAll = W.filter((d) => d.t != null && d.t < P.earlyMin && d.s > 0).length;
      it.restockDays = W.filter((d) => d.restock).length;
      it.promoShare = div(W.filter((d) => d.promo).length, it.saleDays) ?? 0;
      it.disc = tot('dc'); it.discDays = W.filter((d) => d.dc > 0).length;
      // 値引の内訳：全店セール／繰り越し在庫に連動／その他（クーポンなど。区別できない分）
      it.discSale = sum(W.filter((d) => d.sale).map((d) => d.dc));
      it.discStock = mk.link * sum(W.filter((d) => d.dc > 0 && !d.sale).map((d) => d.dc * d.old / d.s));
      it.discEtc = it.disc - it.discSale - it.discStock;
      it.baihen = it.disc + it.wy;                          // 売変III＝値引＋廃棄（売価）
      it.mark = mk.of(it) * (it.list || 0);      // 繰り越し在庫を1個売るごとに、当日納品分より余分に出る値引
      it.avgBuy = div(it.buy, it.orderDays);
      const ordered = it.D.filter((d) => d.b > 0);
      it.first = ordered.length ? ordered[0].i : null; it.last = ordered.length ? ordered[ordered.length - 1].i : null;
      it.ended = it.last == null || it.last < N - 7;
      it.isNew = it.first != null && it.first >= N - P.newDays;
      // 需要：売場にあった時間あたりの販売数。品切れのまま閉店した日は品切れ時刻までを数える
      let ev = 0, ex = 0; const de = Array(7).fill(0), dx = Array(7).fill(0);
      for (const d of W) {
        if (d.open + d.b <= 0 && d.s === 0) { d.exp = 0; continue; }
        d.exp = d.out ? Math.max(0.25, d.t / 1440) : 1;
        ev += d.s; ex += d.exp; de[d.dow] += d.s; dx[d.dow] += d.exp;
      }
      it.demandDays = ex;
      const avail = W.filter((d) => d.exp > 0).length;
      const lam = ex > 0 ? Math.min(ev / ex, 2 * ev / Math.max(1, avail)) : 0;
      it.lam = lam;
      const f = custF[it.si];
      it.lamDow = f.map((v, w) => (de[w] + P.kappa * lam * v) / (dx[w] + P.kappa));
      const se = 1 / Math.sqrt(Math.max(1, ev));
      // 機会損失（数量）：下限・標準・上限。品切れ時刻から閉店（24時）までに売れたはずの数
      for (const d of W) {
        d.lost = [0, 0, 0];
        if (d.t == null) continue;
        const rem = (1440 - d.t) / 1440, l = it.lamDow[d.dow] * rem;
        d.lost = d.out ? [l * Math.max(0, 1 - se) * P.lostLow, l * P.lostStd, l * (1 + se)] : [0, 0, l * (1 + se)];
      }
      it.lostQty = [0, 1, 2].map((k) => sum(W.map((d) => d.lost[k])));
      it.lostDays = [0, 1, 2].map((k) => W.filter((d) => d.lost[k] > 0).length);
      it.lostYen = it.lostQty.map((q) => q * it.price);
      it.lostGross = it.lostQty.map((q) => q * Math.max(0, it.margin));
      const h = hz[it.cls], ca = sum(it.D.map((d) => d.close)), wa = sum(it.D.map((d) => d.w)), base = div(h.w, h.w + h.c) || 0.02;
      it.hazard = (wa + 20 * base) / (wa + ca + 20);        // 売れ残り1個が1日で廃棄になる割合（分類平均で補正）
    }
    return {items, dates, N, from, P, stores, mark: mk, days: N - from, range: [dates[from], dates[N - 1]]};
  }

  const SCEN = {low: {k: 0, hz: 1.5, mk: [1, PARAM.markLow], name: '悲観'}, std: {k: 1, hz: 1, mk: [1, 1], name: '標準'}, high: {k: 2, hz: 0.7, mk: [PARAM.markLow, 1], name: '楽観'}};

  /** 発注数を plan（月〜日の増減。'skip' はその曜日の発注を休む）だけ変えて、過去の期間をなぞり直す */
  function simulate(it, plan, scen, range) {
    const S = SCEN[scen || 'std'], W = range ? it.W.slice(range[0], range[1]) : it.W;
    let extra = 0, dSale = 0, dWaste = 0, dBuy = 0, applied = 0, blocked = 0, dMark = 0;
    const mf = S.mk, byDay = [];
    for (const d of W) {
      const p = plan[d.dow], carry = extra;
      let q = 0;
      if (p && d.b > 0) {
        q = p === 'skip' ? -d.b : p;
        const nb = d.b + q;
        if (nb < 0) q = -d.b;
        else if (nb > 0 && q < 0 && nb < it.lot) { q = 0; blocked++; }   // 実績のない少量発注にはしない
        if (q) applied++;
      }
      extra += q; dBuy += q;
      let ds = 0, dwst = 0;
      if (extra > 0) {
        const cap = d.lost[S.k];
        if (cap > 0) { ds = expectedSold(extra, cap); extra -= ds; }
        dwst = extra * Math.min(1, it.hazard * S.hz); extra -= dwst;
      } else if (extra < 0) {
        const save = Math.min(-extra, d.w); dwst = -save; extra += save;
        const over = -extra - d.close;
        if (over > 0) { const l = Math.min(over, d.s); ds = -l; extra += over; }
      }
      // 値引：繰り越しが増えた分だけ古い在庫の販売が増え（減ればその逆）、値引の出方が変わる
      const mo = (carry > 0 ? Math.min(carry, d.s - d.old) : -Math.min(-carry, d.old)) * it.mark, dm = mo * (carry > 0 ? mf[0] : mf[1]);
      dSale += ds; dWaste += dwst; dMark += dm;
      byDay.push({i: d.i, q, ds, dw: dwst, dm});
    }
    if (extra > 0) {   // 期末に残った増発注分：この先、売れる前に廃棄になる割合だけを廃棄とみなす
      const h = Math.min(1, it.hazard * S.hz), u = div(range ? W.filter((d) => d.lost[S.k] > 0).length : it.lostDays[S.k], W.length) || 0;
      dWaste += extra * (h / (h + u * 0.5 || 1));
    }
    const m = ds => ds * it.margin;
    return {dBuy, dSale, dWaste, dSaleYen: dSale * it.price, dWasteYen: dWaste * (it.list || it.price),
      gSale: m(dSale), gWaste: -dWaste * it.cost, dMark, gMark: -dMark, gain: m(dSale) - dWaste * it.cost - dMark,
      sale: (range ? sum(W.map((d) => d.s)) : it.sale) + dSale, waste: (range ? sum(W.map((d) => d.w)) : it.waste) + dWaste, applied, blocked, byDay};
  }
  const wasteRate = (s, w) => div(w, s + w);

  /** 見込みの補正：直近の日を重く見たうえで、日ごとのばらつき（z×標準誤差）を差し引く */
  function adjusted(it, sim, P, z) {
    const N = it.W.length, last = it.W[N - 1].i, v = sim.byDay.map((d) => d.ds * it.margin - d.dw * it.cost - d.dm), tail = (sim.gain - sum(v)) / N;
    let sw = 0, sx = 0, s2 = 0, va = 0;
    const w = it.W.map((d) => Math.pow(0.5, (last - d.i) / P.halfLife));
    for (let j = 0; j < N; j++) { sw += w[j]; sx += w[j] * (v[j] + tail); s2 += w[j] * w[j]; }
    const mu = sx / sw;
    for (let j = 0; j < N; j++) va += w[j] * (v[j] + tail - mu) ** 2;
    return N * (mu - z * Math.sqrt(va / sw / Math.max(1, sw * sw / s2 - 1)));
  }
  const emptyPlan = () => Array(7).fill(0);
  function dowStats(it) {
    return Array.from({length: 7}, (_, w) => {
      const x = it.W.filter((d) => d.dow === w), o = x.filter((d) => d.b > 0);
      return {w, days: x.length, n: o.length, buy: div(sum(o.map((d) => d.b)), o.length), sale: div(sum(x.map((d) => d.s)), x.length),
        waste: sum(x.map((d) => d.w)), wasteDays: x.filter((d) => d.w > 0).length, out: x.filter((d) => d.out).length,
        earlyOut: x.filter((d) => d.out && d.t < PARAM.earlyMin).length, early: x.filter((d) => d.t != null && d.t < PARAM.earlyMin).length,
        lost: sum(x.map((d) => d.lost[1]))};
    });
  }
  const planText = (plan) => {
    const by = new Map();
    plan.forEach((p, w) => { if (p) { const k = String(p); if (!by.has(k)) by.set(k, []); by.get(k).push(w); } });
    if (!by.size) return '現状維持';
    const nm = (a) => a.length === 7 ? '毎日' : a.join() === '0,1,2,3,4' ? '平日（月〜金）' : a.join() === '5,6' ? '土・日曜' : a.map((w) => DOW[w]).join('・') + '曜';
    return [...by].sort((a, b) => (a[0] === 'skip' ? -9 : +a[0]) - (b[0] === 'skip' ? -9 : +b[0]))
      .map(([k, a]) => k === 'skip' ? `${nm(a)}は発注を休む` : `${nm(a)} ${+k > 0 ? '＋' : '−'}${Math.abs(+k)}個`).join('、');
  };

  /** 単品1つの推奨を決める。候補の計画をすべてリプレイし、標準の見込みが最大のものを選ぶ */
  function recommend(it, ctx) {
    const P = ctx.P, st = dowStats(it), W = it.W;
    const R = {type: 'keep', plan: emptyPlan(), text: '現状維持', conf: 0, reasons: [], notes: [], sim: null, gain: 0, prio: 0};
    it.dow = st; it.rec = R;
    const flag = (type, text, why) => { R.type = type; R.text = text; R.reasons.push(why); return R; };
    const recent = (f) => it.D.slice(-14).filter(f).length;
    const trouble = it.waste > 0 || it.outDays > 0;
    R.potential = Math.max(0, it.lostGross[1]) + it.wasteCost + it.discStock;   // 要確認の並び順に使う、問題の大きさ（改善見込みではない）
    if (it.ended) return flag('ended', '今の発注はなし', `直近7日間に発注がありません。販売終了・期間限定の可能性があるため、増減の提案はしていません。`);
    if (it.orderDays < P.minOrderDays) return trouble ? flag('check', '要確認', `発注した日が${it.orderDays}日しかなく、増減を判断できるだけのデータがありません。`) : R;
    const cand = [];
    let weak = null;       // 見込みはあるが、ばらつきを考えると根拠が足りない案
    const reject = (p, s, why) => { if (!weak || s.gain > weak.s.gain) weak = {p, s, why}; return null; };
    const okDow = st.filter((x) => x.n >= P.minDowDays).map((x) => x.w);
    const groups = [['all', [0, 1, 2, 3, 4, 5, 6]], ['wd', [0, 1, 2, 3, 4]], ['we', [5, 6]]];
    const mk = (ws, q) => { const p = emptyPlan(); ws.forEach((w) => { p[w] = q; }); return p; };
    const maxUp = Math.min(P.maxUp, it.avgBuy >= 8 ? 3 : it.avgBuy >= 4 ? 2 : 1), maxDn = Math.max(1, Math.min(5, Math.round(it.avgBuy / 2)));
    const test = (p, kind, ws) => {
      const s = simulate(it, p, 'std');
      if (!s.applied || s.gain < P.minGain) return null;
      const up = ws.filter((w) => p[w] !== 'skip' && p[w] > 0), dn = ws.filter((w) => p[w] === 'skip' || p[w] < 0);
      const tgt = W.filter((d) => ws.includes(d.dow) && d.b > 0);
      if (s.blocked > s.applied) return null;
      const evUp = W.filter((d) => up.includes(d.dow) && d.out && d.b > 0).length, evDn = W.filter((d) => dn.includes(d.dow) && d.over).length;
      if (up.length && evUp < P.minEvents) return reject(p, s, 'few');
      if (dn.length && evDn < P.minEvents) return reject(p, s, 'few');
      if (dn.length) {   // 廃棄は週ごとに出る商品が入れ替わりやすい。直近2週の両方で出ているものだけを減らす対象にする
        const L = W.length, wk = (a, b) => W.slice(a, b).some((d) => dn.includes(d.dow) && d.over);
        if (P.dnWeeks >= 1 && !wk(L - 7, L)) return reject(p, s, 'gone');
        if (P.dnWeeks >= 2 && !wk(L - 14, L - 7)) return reject(p, s, 'gone');
      }
      const adj = adjusted(it, s, P, up.length ? P.zUp : P.zDn);
      if (adj < P.minGain * W.length / 28) return reject(p, s, 'noise');
      const lo = simulate(it, p, 'low');
      const c = {p, kind, ws, s, lo, adj, tgt: tgt.length, evUp, evDn};
      cand.push(c); return c;
    };
    const qs = []; for (let q = 1; q <= maxUp; q++) qs.push(q); for (let q = 1; q <= maxDn; q++) qs.push(-q);
    for (const [kind, ws] of groups) for (const q of qs) test(mk(ws, q), kind, ws);
    // 曜日ごとに最もよい増減を選び、組み合わせる
    const best = {};
    for (const w of okDow) {
      let b = null;
      for (const q of qs.concat(st[w].buy <= Math.max(3, it.lot + 0.5) ? ['skip'] : [])) {
        const c = test(mk([w], q), 'dow', [w]); if (c && (!b || c.adj > b.adj)) b = c;
      }
      if (b) best[w] = b;
    }
    const bw = Object.keys(best).map(Number);
    if (bw.length > 1) { const p = emptyPlan(); bw.forEach((w) => { p[w] = best[w].p[w]; }); test(p, 'dow', bw); }
    // 総発注数を変えない曜日間の振り替え（1個減らす曜日と1個増やす曜日の組）
    const dn1 = okDow.filter((w) => st[w].wasteDays >= P.minEvents), up1 = okDow.filter((w) => st[w].out >= P.minEvents);
    for (const a of dn1) for (const b of up1) if (a !== b) {
      const p = emptyPlan(); p[a] = -1; p[b] = 1; test(p, 'dow', [a, b]);
      const s = simulate(it, p, 'std');   // 確実とは言えない組も「振り替え候補」として別に持つ
      if (s.gain >= P.minGain && s.blocked <= s.applied && (!R.shift || s.gain > R.shift.s.gain)) R.shift = {from: a, to: b, s, plan: p, wasteDays: st[a].wasteDays, out: st[b].out};
    }
    // 曜日の細かい提案は当てはめ過ぎになりやすいので、まとめた計画との差が小さければまとめた計画を選ぶ
    const val = (c) => c.adj;
    cand.sort((a, b) => val(b) - val(a));
    const c = cand[0];
    if (!c) {
      const big = it.lostGross[1] + it.wasteCost >= 1500;
      if (it.wasteDays >= 3 && it.wasteCost >= 700 && it.lot >= 2 && it.avgBuy <= it.lot + 0.5) return flag('check', '要確認', `廃棄が${it.wasteDays}日出ていますが、発注はすでに実績上の最小（${it.lot}個）です。品揃えを続けるか、隔日の発注にするかの判断が必要です。`);
      const burst = sum(W.slice(-7).map((d) => d.w));
      if (burst >= 4 && burst >= it.waste * 0.6) return flag('check', '要確認', `直近1週間に廃棄が${burst}個まとまって出ています（それ以前は${it.waste - burst}個）。特売の終了・発注残・売場変更など、いつもと違う事情がないか確認してください。`);
      if (weak && big) {
        const md = W.filter((d) => d.dc > 0 && !d.sale && d.old > 0).length, over = [it.wasteDays ? `廃棄が${it.wasteDays}日` : '', md ? `在庫由来とみられる値引が${md}日` : ''].filter(Boolean).join('、');
        R.weak = weak.p;
        return flag('check', '要確認', {few: '品切れや廃棄が起きた日が少なく、同じ曜日での繰り返しを確認できません。',
          gone: `期間全体では${over}ありますが、直近2週は続いていません。すでに改善している可能性があります。`,
          noise: weak.p.some((v) => v === 'skip' || v < 0) ? `${over}ありますが、減らすと売り逃しも増えるため、荒利益が良くなるとは言い切れません。` : `品切れのまま閉店した日が${it.outDays}日ありますが、1個増やしても売れ残る日があり、原価を差し引くと荒利益が増えるとは言い切れません。`}[weak.why]);
      }
      return R;
    }
    R.plan = c.p; R.text = planText(c.p); R.sim = {low: c.lo, std: c.s, high: simulate(it, c.p, 'high')}; R.gain = c.adj; R.raw = c.s.gain;
    const hasUp = c.p.some((x) => x !== 'skip' && x > 0), hasDn = c.p.some((x) => x === 'skip' || x < 0);
    R.type = hasUp && hasDn ? 'dow' : hasUp ? 'inc' : 'dec';
    R.kind = c.kind; R.target = c.tgt; R.evUp = c.evUp; R.evDn = c.evDn;
    // 信頼度：対象日数・起きた回数・起きた割合・悲観でも損しないか。直近の状況や特売で下げる
    let k = 0;
    const evr = Math.max(div(c.evUp, c.tgt) ?? 0, div(c.evDn, c.tgt) ?? 0), ev = c.evUp + c.evDn;
    if (c.tgt >= 14) k++;
    if (ev >= 6) k++;
    if (evr >= 0.6) k++;
    if (c.lo.gain >= 0) k++;
    R.live = recent((d) => c.ws.includes(d.dow) && ((hasUp && d.out) || (hasDn && d.over)));
    if (R.live === 0) { k -= 2; R.notes.push('直近2週間は同じ問題が起きていません。すでに改善している可能性があります。'); }
    if (it.promoShare >= P.promoShare) { k--; R.notes.push(`販売日の${Math.round(it.promoShare * 100)}%で値引き・特売の価格で売れています。通常価格の需要とは異なる可能性があります。`); }
    if (it.isNew) { k--; R.notes.push('取り扱い開始から2週間以内の商品です。売れ行きが落ち着くまで変わる可能性があります。'); }
    if (!it.costKnown) { k--; R.notes.push('原価を単品で確認できないため、分類の平均原価率で計算しています。'); }
    R.conf = k >= 4 ? 3 : k >= 2 ? 2 : 1;
    if (c.tgt < 14) { R.conf = Math.min(R.conf, 2); R.notes.push(`対象の発注日が${c.tgt}日だけです。目安として小さく試してください。`); }
    if (it.lot >= 2 && hasDn) R.notes.push(`この商品を${it.lot}個未満で発注した実績がないため、${it.lot}個を下回る提案はしていません。`);
    if (hasDn && !hasUp) { R.conf = 1; R.notes.push('過去2週の検証では、減らす提案の効果は安定して確認できていません。廃棄は週ごとに出る商品が入れ替わりやすいため、1〜2週間だけ試して見直してください。'); }
    if (R.live === 0) {
      R.weak = c.p; R.type = 'check'; R.text = '要確認'; R.gain = 0; R.plan = emptyPlan(); R.sim = null;
      R.reasons.push('期間の前半に問題がありましたが、直近2週間は起きていません。数値での提案は見送っています。');
      return R;
    }
    if (hasUp) {
      const ts = W.filter((d) => d.out && d.b > 0 && c.p[d.dow] !== 'skip' && c.p[d.dow] > 0).map((d) => d.t);
      const m = median(ts); R.outTime = m;
      R.reasons.push(`増やす対象の${W.filter((d) => d.b > 0 && c.p[d.dow] !== 'skip' && c.p[d.dow] > 0).length}日中${c.evUp}日で、品切れのまま閉店（品切れ時刻の中央 ${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}）`);
    }
    if (hasDn) {
      const dd = W.filter((d) => d.b > 0 && (c.p[d.dow] === 'skip' || c.p[d.dow] < 0)), on = W.filter((d) => c.p[d.dow] === 'skip' || c.p[d.dow] < 0), q = sum(on.map((d) => d.w)), m = sum(on.map((d) => d.sale ? 0 : d.dc));
      R.reasons.push(`減らす対象の${dd.length}日中${c.evDn}日で、廃棄か在庫由来とみられる値引が発生（廃棄${q}個・原価${Math.round(q * it.cost).toLocaleString('ja-JP')}円、値引${Math.round(m).toLocaleString('ja-JP')}円）`);
    }
    if (R.type === 'dow') R.reasons.push(Math.abs(c.s.dBuy) <= Math.max(2, it.buy * 0.03) ? '総発注数はほぼ変えず、曜日間の振り替えで改善できます' : '曜日によって過不足が逆になっています');
    R.risk = wasteRisk(it, c.p);
    return R;
  }
  function wasteRisk(it, plan) {
    const s = simulate(it, plan, 'std'), r = wasteRate(s.sale, s.waste) ?? 0, r0 = wasteRate(it.sale, it.waste) ?? 0;
    return r >= 0.12 || r - r0 >= 0.05 ? 3 : r >= 0.06 || r - r0 >= 0.02 ? 2 : 1;
  }
  const GROUP_DAYS = [[0, 1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4], [5, 6], [0], [1], [2], [3], [4], [5], [6]];
  /**
   * 店舗×カテゴリ×曜日で、1商品につき1個ずつ減らす計画。
   * 商品1つずつでは廃棄や値引の日数が少なくて判断できないものを、同じカテゴリの合計で判断する。
   * 商品別の提案がある商品は除くので、商品別の見込みと足しても二重計上にならない。
   */
  function groupCuts(ctx) {
    const P = ctx.P, G = new Map(), out = [];
    ctx.items.forEach((x) => {
      x.group = null;
      if (x.ended || x.orderDays < P.minOrderDays || x.rec.gain > 0 || !x.cat || x.cat[0] === '（') return;
      const k = x.st + '|' + x.cat; if (!G.has(k)) G.set(k, []); G.get(k).push(x);
    });
    for (const A of G.values()) {
      if (A.length < P.groupMin) continue;
      const n = A[0].W.length; let best = null;
      for (const ws of GROUP_DAYS) {
        const plan = emptyPlan(); ws.forEach((w) => { plan[w] = -1; });
        const L = A.map((x) => ({x, s: simulate(x, plan, 'std')})).filter((q) => q.s.applied > 0);
        if (L.length < P.groupMin) continue;
        const v = Array(n).fill(0);
        L.forEach(({x, s}) => s.byDay.forEach((d, j) => { v[j] += d.ds * x.margin - d.dw * x.cost - d.dm; }));
        const mu = sum(v) / n, se = Math.sqrt(sum(v.map((a) => (a - mu) ** 2)) / (n - 1) / n), gain = n * (mu - P.zDn * se);
        if (gain < P.groupGain * n / 28 || (best && gain <= best.gain)) continue;
        best = {plan, L, v, gain, ws};
      }
      if (!best) continue;
      const t = (k) => sum(best.L.map((q) => q.s[k])), weeks = [];
      for (let b = n; b >= 7; b -= 7) weeks.unshift(sum(best.v.slice(b - 7, b)));
      const g = {st: A[0].st, cat: A[0].cat, plan: best.plan, ws: best.ws, items: best.L.map((q) => q.x), gain: best.gain, raw: t('gain'), gSale: t('gSale'), gWaste: t('gWaste'), gMark: t('gMark'),
        dBuy: t('dBuy'), dSale: t('dSale'), dWaste: t('dWaste'), dMark: t('dMark'), weeks, plus: weeks.filter((x) => x > 0).length};
      g.name = 'まとめて：' + g.cat; g.key = g.st + '|' + g.name; g.conf = weeks.length >= 4 && g.plus === weeks.length ? 2 : 1;   // 4週分しかないので「高」にはしない
      g.items.forEach((x) => { x.group = g; });
      out.push(g);
    }
    return out.sort((a, b) => b.gain - a.gain);
  }

  /** 全単品の推奨と優先度。優先度は「見込み額×信頼度」の順位で決める */
  function recommendAll(ctx) {
    ctx.items.forEach((it) => recommend(it, ctx));
    const w = [0, 0.4, 0.7, 1];
    ctx.items.forEach((it) => { const R = it.rec; R.score = R.gain * w[R.conf]; });
    for (const s of ctx.stores) {   // 店舗内の順位：累計見込みの上位5割を高、8割までを中
      const a = ctx.items.filter((x) => x.st === s && x.rec.gain > 0).sort((x, y) => y.rec.score - x.rec.score), T = sum(a.map((x) => x.rec.score));
      let c = 0; a.forEach((x) => { x.rec.prio = c < T * 0.5 && x.rec.conf >= 2 ? 3 : c < T * 0.8 ? 2 : 1; c += x.rec.score; });
    }
    ctx.groups = groupCuts(ctx);
    return baihen(ctx);
  }

  /**
   * 売変III（値引＋廃棄、売価）の見立て。発注提案とは別に「どこを見直すとよいか」だけを分ける。
   * gap は、同じ商品を売るほかの店（2店以上）の平均値引率との差を金額にしたもの。改善見込みではなく、店の違いの大きさ。
   */
  function baihen(ctx) {
    const by = new Map(); ctx.items.forEach((x) => { if (x.sale > 0) { if (!by.has(x.name)) by.set(x.name, []); by.get(x.name).push(x); } });
    ctx.items.forEach((x) => {
      const o = (by.get(x.name) || []).filter((q) => q.st !== x.st), full = x.y + x.disc;
      x.discRate = div(x.disc, full); x.baiRate = div(x.baihen, full);
      const od = sum(o.map((q) => q.disc)), of = sum(o.map((q) => q.y + q.disc));
      x.peerRate = new Set(o.map((q) => q.st)).size >= 2 ? div(od, of) : null;
      x.gap = x.peerRate == null || x.discRate == null ? null : (x.discRate - x.peerRate) * full;
      x.bai = x.baihen <= 0 ? '' : x.ended ? 'ended' : x.rec.gain > 0 ? 'order' : x.group ? 'group' : x.discSale >= x.baihen * 0.5 ? 'sale'
        : x.orderDays >= ctx.P.minOrderDays && x.g < x.baihen ? 'item' : x.gap != null && x.gap >= 500 && x.discRate >= x.peerRate + 0.03 ? 'gap' : 'keep';
    });
    return ctx;
  }

  /**
   * 店舗ごとの値引の出し方の違い。前日からの在庫を売るときの値引（全店セールの日を除く）を、同じ商品のほかの店の出し方と比べる。
   * share は販売のうち前日からの在庫の割合（定価ベース）、diff は「ほかの店と同じ出し方だった場合」との差額。
   * freq は前日からの在庫を売った日のうち値引のあった日の割合、depth は値引のあった日の値引率。…All は全店の値。
   * range（[開始, 終了)）を渡すと、対象期間のうちその日だけで計算する。
   */
  function storeDiff(ctx, items, range) {
    const K = ['old', 's', 'n', 'k', 'da', 'fa'], zero = (o) => { K.forEach((q) => { o[q] = 0; }); return o; }, m = new Map();
    const one = (x) => {
      const o = zero({st: x.st, dc: 0, list: x.list});
      (range ? x.W.slice(range[0], range[1]) : x.W).forEach((d) => {
        if (!(d.s > 0) || d.sale) return;
        o.dc += d.dc * d.old / d.s; o.old += d.old; o.s += d.s;
        if (d.old > 0) { o.n++; if (d.dc > 0) { o.k++; o.da += d.dc; o.fa += d.y + d.dc; } }
      });
      return o;
    };
    ctx.items.forEach((x) => { if (x.list) { if (!m.has(x.name)) m.set(x.name, []); m.get(x.name).push(one(x)); } });
    const all = zero({}), R = ctx.stores.map((st) => zero({st, actual: 0, expect: 0}));
    new Set(items.map((x) => x.name)).forEach((name) => (m.get(name) || []).forEach((o) => {
      const r = R.find((q) => q.st === o.st), p = m.get(name).filter((q) => q.st !== o.st), po = sum(p.map((q) => q.old));
      if (!r) return;
      K.forEach((q, i) => { const v = o[q] * (i < 2 ? o.list : 1); r[q] += v; all[q] += v; });
      if (po > 0 && o.old > 0) { r.actual += o.dc; r.expect += sum(p.map((q) => q.dc)) / po * o.old; }
    }));
    return R.map((r) => ({st: r.st, actual: r.actual, expect: r.expect, diff: r.actual - r.expect, share: div(r.old, r.s), shareAll: div(all.old, all.s), freq: div(r.k, r.n), freqAll: div(all.k, all.n), depth: div(r.da, r.fa), depthAll: div(all.da, all.fa)}));
  }

  /** 推奨ロジックの答え合わせ：途中までのデータで推奨を作り、その後の7日間でリプレイして見込みと比べる */
  function backtest(daily, days, stores, opt, ctx) {   // ctx：計算済みの全期間の結果があれば使い回す
    const N = daily.dates.length, full = ctx && ctx.N === N && ctx.from === 0 ? ctx : prepare(daily, days, stores, Object.assign({}, opt, {window: N})), out = [];
    for (const cut of [N - 14, N - 7]) {
      if (cut < 14) continue;
      const d2 = Object.assign({}, daily, {dates: daily.dates.slice(0, cut), rows: daily.rows.map((r) => { const q = r.slice(); q[8] = r[8].filter((z) => z[0] < cut); return q; })});
      const t = recommendAll(prepare(d2, Object.assign({}, days, {rows: days.rows.filter((r) => r[1] < daily.dates[cut])}), stores, opt));
      t.items.forEach((x, i) => {
        if (!(x.rec.gain > 0)) return;
        const g = (s) => simulate(full.items[i], x.rec.plan, s, [cut, cut + 7]).gain;
        out.push({cut, type: x.rec.type, conf: x.rec.conf, st: x.st, expect: x.rec.gain / t.days * 7, low: g('low'), std: g('std'), high: g('high')});
      });
      t.groups.forEach((q) => {
        const g = (s) => sum(q.items.map((x) => simulate(full.items[x.id], q.plan, s, [cut, cut + 7]).gain));
        out.push({cut, type: 'group', conf: q.conf, st: q.st, expect: q.gain / t.days * 7, low: g('low'), std: g('std'), high: g('high')});
      });
    }
    return out;
  }

  /** 複数の商品を合計した、前後比較用の1つの商品。まとめて減らす提案の効果検証に使う */
  function merge(items) {
    const a = items[0], o = {key: '', st: a.st, name: '', items, ended: false, first: 0};
    ['div', 'dept', 'cls', 'scl', 'cat'].forEach((k) => { o[k] = items.every((x) => x[k] === a[k]) ? a[k] : null; });
    o.D = a.D.map((d, i) => {
      const q = items.map((x) => x.D[i]), t = (k) => sum(q.map((z) => z[k]));
      return {i, date: d.date, dow: d.dow, b: t('b'), s: t('s'), w: t('w'), y: t('y'), wy: t('wy'), g: t('g'), dc: t('dc'), promo: false, early: q.filter((z) => z.t != null && z.t < PARAM.earlyMin).length / items.length};
    });
    return o;
  }

  /** 改善前後の比較：曜日構成をそろえた1日平均で比べる。group を渡すと同じ期間の他商品の変化も返す */
  function beforeAfter(it, startDate, ctx, opt) {
    const o = Object.assign({before: 14, excludePromo: false}, opt);
    const si = ctx.dates.findIndex((d) => d >= startDate);
    if (si < 0) return {ok: false, why: '実施日以降のデータがまだありません。', afterDays: 0};
    const pick = (x, a, b) => x.D.slice(Math.max(0, a), b).filter((d) => !o.excludePromo || !d.promo);
    const stat = (x) => {
      const A = pick(x, si - o.before, si), B = pick(x, si, ctx.N);
      const ws = [0, 1, 2, 3, 4, 5, 6].filter((w) => A.some((d) => d.dow === w) && B.some((d) => d.dow === w));
      if (!ws.length) return null;
      const agg = (L) => {   // 共通する曜日だけを同じ重みで平均
        const v = (f) => sum(ws.map((w) => { const q = L.filter((d) => d.dow === w); return sum(q.map(f)) / q.length; })) / ws.length;
        const s = v((d) => d.s), wst = v((d) => d.w);
        return {n: L.length, sale: s, waste: wst, wasteRate: wasteRate(s, wst), early: v((d) => d.early ?? (d.t != null && d.t < PARAM.earlyMin ? 1 : 0)), gross: v((d) => d.g), bai: v((d) => d.dc + d.wy), buy: v((d) => d.b), promo: v((d) => (d.promo ? 1 : 0))};
      };
      return {before: agg(A), after: agg(B), ws};
    };
    const m = stat(it);
    if (!m) return {ok: false, why: '前後で共通する曜日のデータがありません。', afterDays: ctx.N - si};
    // 参考：同じ店舗・同じ分類で、対応していない商品の平均の変化
    const ex = o.exclude || new Set([it.key]);
    const own = new Set((it.items || []).map((x) => x.key)), peers = ctx.items.filter((x) => x.st === it.st && (it.items ? x.cat === it.cat : x.cls === it.cls) && !own.has(x.key) && !ex.has(x.key) && !x.ended && x.first < si);
    const ps = peers.map(stat).filter(Boolean);
    const avg = (k) => ps.length ? sum(ps.map((p) => p.after[k] - p.before[k])) / ps.length : null;
    return {ok: true, before: m.before, after: m.after, dows: m.ws, afterDays: ctx.N - si, enough: ctx.N - si >= 14,
      peers: ps.length, peer: {sale: avg('sale'), waste: avg('waste'), gross: avg('gross'), early: avg('early'), bai: avg('bai')}};
  }

  return {PARAM, SCEN, DOW, prepare, markRate, simulate, recommend, recommendAll, groupCuts, storeDiff, merge, beforeAfter, backtest, dowStats, planText, wasteRisk, wasteRate, expectedSold, emptyPlan, div, sum, median, dowOf};
});
