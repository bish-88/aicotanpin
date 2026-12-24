/* 画面本体：ホーム／アクション／曜日計画／商品・商品詳細／シミュレーター／効果検証／店舗比較／分析／データと定義 */
window.AICO_START = (D) => {
  'use strict';
  const U = window.AICO_UI, E = window.AICO_ENGINE, {f, $, h, btn, chips, select, sec, kv, table} = U, div = E.div, sum = E.sum, DOW = [...E.DOW];
  const META = D.meta, STORES = META.stores;
  const SHORT = {'豊中服部元町一丁目': '元町', '吹田豊津中学校前': '豊津中', '新御堂筋上新田': '上新田', '吹田青山台三丁目': '青山台'}, sh = (s) => SHORT[s] || s;
  const ctx = E.recommendAll(E.prepare(D.daily, D.days, STORES)), ITEMS = ctx.items, N = ctx.N, KEY = new Map(ITEMS.map((x) => [x.key, x]));
  const pref = U.store.get('aico-view', {});
  const ST = {mode: pref.mode === 'store' ? 'store' : 'sc', store: pref.mode === 'store' && STORES.includes(pref.store) ? pref.store : '', per: 'all', lv: 'cat', cat: '', glv: 'cat', page: 'home', item: null, view: pref.view || (innerWidth >= 1024 ? 'table' : 'card'), dow: (new Date().getDay() + 6) % 7};
  const A = {D, META, ctx, STORES, sh, ST};
  const L = window.AICO_ANALYSIS(A);
  const savePref = () => U.store.set('aico-view', {mode: ST.mode, store: ST.store, view: ST.view});

  const TYPE = {inc: ['▲', '発注増'], dec: ['▼', '発注減'], dow: ['⇄', '曜日で振り替え'], check: ['？', '要確認'], keep: ['－', '現状維持'], ended: ['■', '直近の発注なし']};
  const CONF = ['—', '低', '中', '高'], PRIO = ['', '低', '中', '高'], RISK = ['', '低', '中', '高'];
  const STATUS = ['未対応', '対応予定', '対応済み', '効果確認中', '見直し必要'];
  const isAct = (x) => x.rec.gain > 0;
  const badge = (x) => h('span.act.' + x.rec.type, TYPE[x.rec.type][0] + ' ', isAct(x) ? x.rec.text : TYPE[x.rec.type][1]);
  const nameBtn = (x) => btn(x.name, () => openItem(x), 'nm');
  Object.assign(A, {badge, nameBtn, go, render});
  const byPrio = (a, b) => b.rec.prio - a.rec.prio || b.rec.score - a.rec.score || (b.rec.potential || 0) - (a.rec.potential || 0);
  const who = () => ST.store ? sh(ST.store) : `${STORES.length}店舗合計`;
  const scopeLabel = () => who() + (ST.cat ? `・${L.catLabel()}` : '');
  const gainOf = (its) => sum(its.map((x) => x.rec.gain || 0));
  /** 改善見込みの内訳。4つを足すと必ず見込み額になる（二重計上しない） */
  const parts = (x) => { const s = x.rec.sim.std; return {sale: s.gSale, waste: s.gWaste, mark: s.gMark, adj: x.rec.gain - s.gain, total: x.rec.gain}; };
  /** カテゴリでまとめて減らす提案（今の絞り込みに全商品が入るものだけ）。商品別の提案とは対象商品が重ならない */
  const groupsIn = () => ctx.groups.filter((g) => (!ST.store || g.st === ST.store) && g.items.every(L.inCat));
  const gainG = (gs) => sum(gs.map((g) => g.gain));
  const dayOf = (g) => E.planText(g.plan).replace(/ −1個$/, '');
  let BT = null; const backtest = () => BT || (BT = E.backtest(D.daily, D.days, STORES, null, ctx));
  const later = (el, fill) => { if (BT) fill(); else setTimeout(fill, 60); return el; };   // 答え合わせは計算に時間がかかるため、最初の画面を出してから入れる
  const btRate = () => { const b = backtest(), e = sum(b.map((x) => x.expect)); return e > 0 ? sum(b.map((x) => x.std)) / e : null; };

  // ================= 対応状況（この端末のブラウザに保存） =================
  let LOG = U.store.get('aico-actions', {});
  const statusOf = (x) => LOG[x.key] ? LOG[x.key].status : 0;
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  /** 記録に残す提案の内容。まとめて減らす提案（rec がない）は、対象商品も残して後で同じ商品どうしを比べられるようにする */
  const planOf = (x) => x.rec ? {plan: x.rec.plan.map(String), text: isAct(x) ? x.rec.text : TYPE[x.rec.type][1], gain: Math.round(x.rec.gain || 0)} : {plan: x.plan.map(String), text: `${dayOf(x)} 1個ずつ減らす（${x.items.length}品）`, gain: Math.round(x.gain), items: x.items.map((q) => q.name)};
  function setLog(x, patch) {
    const o = LOG[x.key] || {store: x.st, name: x.name, status: 0, start: '', memo: '', ...planOf(x)};
    Object.assign(o, patch, {updated: new Date().toISOString()});
    if (o.status >= 2 && !o.start) o.start = today();
    if (o.status === 0 && !o.memo) delete LOG[x.key]; else LOG[x.key] = o;
    if (!U.store.set('aico-actions', LOG)) U.toast('このブラウザでは保存できません。CSVで書き出してください'); else if ('status' in patch) U.toast(`「${STATUS[patch.status]}」にしました`);
  }
  const statusSel = (x, after) => { const e = select(STATUS.map((t, i) => [String(i), t]), String(statusOf(x)), (v) => { setLog(x, {status: +v}); e.className = 'st s' + v; if (after) after(); }, `${x.name}の対応状況`); e.className = 'st s' + statusOf(x); return e; };

  // ================= 共通の部品 =================
  const cellOf = (x, w) => {
    const p = x.rec.plan[w], n = x.dow ? x.dow[w].n : 0;
    if (p === 'skip') return ['dn', '休'];
    if (p > 0) return ['up', '＋' + p]; if (p < 0) return ['dn', '−' + -p];
    return n < ctx.P.minDowDays ? ['na', '要確認'] : ['', '0'];
  };
  const weekStrip = (x) => h('div.wk', {role: 'img', 'aria-label': '曜日別の調整：' + DOW.map((d, w) => d + cellOf(x, w)[1]).join('、')}, DOW.map((d, w) => { const [c, t] = cellOf(x, w); return h('span', {class: c}, d, h('b', {style: t.length > 2 ? 'font-size:10px' : null}, t)); }));
  const nowBuy = (x) => { const ws = DOW.map((_, w) => w).filter((w) => x.rec.plan[w]); const q = x.W.filter((d) => ws.includes(d.dow) && d.b > 0); return {n: div(sum(q.map((d) => d.b)), q.length), ws}; };
  function actCard(x) {
    const R = x.rec, a = isAct(x), nb = a ? nowBuy(x) : null, p = a ? parts(x) : null;
    return h('article.card', h('div.hd', h('div', nameBtn(x), h('div.meta', `${sh(x.st)}・${x.cat}`)), a ? h('span.pr.p' + R.prio, '優先度 ' + PRIO[R.prio]) : h('span.pr', '要確認')),
      h('div.rec.' + R.type, h('div.t', `${TYPE[R.type][0]} ${a ? R.text : '数値の提案は見送り'}`), h('div.now', a ? `いま対象日は平均${f.n1(nb.n)}個を発注` : `いま発注日は平均${f.n1(x.avgBuy)}個`),
        h('div.gain', a ? [h('b', f.syen(R.gain)), `荒利益/${ctx.days}日`] : [h('b', f.yen(R.potential)), '影響額の目安'])),
      h('p.why', R.reasons.join('。')),
      h('div.row', h('span.tag', `信頼度 ${a ? CONF[R.conf] : '判断保留'}`), a ? h('span.tag', `廃棄リスク ${RISK[R.risk]}`) : null, x.isNew ? h('span.tag', '新商品') : null, x.promoShare >= ctx.P.promoShare ? h('span.tag', '値引き・特売が多い') : null),
      h('details', h('summary', '内訳と注意点'), a ? [weekStrip(x), kv([['売り逃しの改善（荒利益）', f.syen(p.sale)], ['廃棄の増減（原価）', f.syen(p.waste)], ['値引の増減（推定）', f.syen(p.mark)], ['ばらつき分の割引', f.syen(p.adj)], ['推定荒利益改善額', f.syen(p.total)], ['悲観〜楽観', `${f.syen(R.sim.low.gain)}〜${f.syen(R.sim.high.gain)}`], ['廃棄高の増減（売価）', f.syen(R.sim.std.dWasteYen)]])] : kv([['廃棄の原価', f.yen(x.wasteCost)], ['推定値引額', f.yen(x.disc)], ['売変III', f.yen(x.baihen)], ['機会損失推定額（荒利）', f.yen(x.lostGross[1])], ['発注日数', x.orderDays + '日']]),
        R.notes.length ? h('ul.list.small', R.notes.map((t) => h('li', t))) : null),
      h('div.foot-row', statusSel(x), btn('詳しく見る', () => openItem(x), 'link')));
  }
  const groupLine = (g, x) => {   // 対象の曜日の、いまの平均発注と変更後。最小の発注数を下回る日は変えない
    const q = x.W.filter((d) => g.plan[d.dow] && d.b > 0), a = (fn) => sum(q.map(fn)) / q.length;
    return [a((d) => d.b), a((d) => (d.b - 1 > 0 && d.b - 1 < x.lot ? d.b : d.b - 1))];
  };
  function groupCard(g) {
    const n = g.items.length, days = g.items[0].W.filter((d) => g.plan[d.dow]).length, per = sum(g.items.map((x) => sum(x.W.filter((d) => g.plan[d.dow]).map((d) => d.b)))) / days;
    const rows = g.items.map((x) => [x, ...groupLine(g, x)]).sort((a, b) => b[1] - a[1]), text = [`【${sh(g.st)}】${g.cat}：${dayOf(g)}の納品を1個ずつ減らす（${n}品）`, ...rows.map(([x, a, b]) => `・${x.name}（平均${f.n1(a)}個→${f.n1(b)}個）`)].join('\n');
    return h('article.card', h('div.hd', h('div', h('b', g.cat), h('div.meta', `${sh(g.st)}・対象${n}品`)), h('span.pr', 'まとめて減らす')),
      h('div.rec.dec', h('div.t', `▼ ${dayOf(g)} 1個ずつ減らす`), h('div.now', `対象品の合計で、いまは1日平均${f.n0(per)}個を発注`), h('div.gain', h('b', f.syen(g.gain)), `荒利益/${ctx.days}日`)),
      h('p.why', `過去${g.weeks.length}週に当てはめると、${g.plus === g.weeks.length ? '毎週プラス' : `${g.plus}週でプラス`}です（週ごとに ${g.weeks.map((v) => f.syen(v)).join('、')}）。`),
      h('div.row', h('span.tag', `信頼度 ${CONF[g.conf]}`), h('span.tag', '商品別の提案とは別の商品')),
      h('details', h('summary', '内訳と対象商品'), kv([['廃棄の減少（原価）', f.syen(g.gWaste)], ['値引の減少（推定）', f.syen(g.gMark)], ['売り逃しの増加（荒利益）', f.syen(g.gSale)], ['ばらつき分の割引', f.syen(g.gain - g.raw)], ['推定荒利益改善額', f.syen(g.gain)], ['発注の増減', `${f.sn1(g.dBuy)}個/${ctx.days}日`]]),
        table([['商品', 'l'], ['いまの平均'], ['変更後']], rows.map(([x, a, b]) => h('tr', h('td.w', nameBtn(x)), h('td.n', f.n1(a) + '個'), h('td.n', f.n1(b) + '個'))), {label: `${g.cat}の対象商品`}),
        h('p.small.muted', '過去の最小の発注数を下回る日は変えません。売場の陳列量が減る影響は計算に入っていないため、2週間試して品切れが増えていないか確認してください。')),
      h('div.foot-row', statusSel(g), btn('対象商品をコピー', () => U.copy(text), 'link')));
  }
  /** 一覧の上やホームに置く、まとめて減らす提案の短い一覧 */
  const groupRows = (gs) => h('div.dps', gs.map((g) => h('div.dp', h('div', btn(`${g.cat}：${dayOf(g)}に1個ずつ減らす`, () => { AF.t = 'group'; go('actions'); }, 'nm'), h('div.meta', `${sh(g.st)}・${g.items.length}品まとめて・信頼度 ${CONF[g.conf]}`)), h('b', f.syen(g.gain)))));
  const groupSec = (gs) => gs.length ? sec('カテゴリでまとめて減らす', `値引と廃棄（売変III）をカテゴリで合計すると、減らした方がよいと分かった曜日です。金額は${ctx.days}日間の荒利益の見込み`, groupRows(gs)) : null;
  const actTable = (rows) => table([['優先度', 'l'], ['商品', 'l'], ['店舗', 'l'], ['推奨', 'l'], ['対応状況', 'l'], ['対象日の平均発注'], ['推定荒利益改善額'], ['売り逃し改善'], ['廃棄（原価）'], ['値引'], ['信頼度', 'l'], ['廃棄リスク', 'l'], ['理由', 'l']], rows.map((x) => { const R = x.rec, a = isAct(x), p = a ? parts(x) : null; return h('tr', h('td.l', h('span.pr.p' + (R.prio || 0), a ? PRIO[R.prio] : '確認')), h('td.w', nameBtn(x), h('div.meta', x.cat)), h('td.l', sh(x.st)), h('td.l', badge(x)), h('td.l', statusSel(x)), h('td.n', f.n1(a ? nowBuy(x).n : x.avgBuy)), h('td.n', h('b', a ? f.syen(R.gain) : '—')), h('td.n', a ? f.syen(p.sale) : '—'), h('td.n', a ? f.syen(p.waste) : '—'), h('td.n', a ? f.syen(p.mark) : '—'), h('td.l', a ? CONF[R.conf] : '保留'), h('td.l', a ? RISK[R.risk] : '—'), h('td.w.small', R.reasons.join('。'))); }), {label: 'アクション一覧'});
  function paged(rows, step, draw) {   // 大量の商品は少しずつ描く
    const box = h('div.stack'); let n = step;
    const go2 = () => U.put(box, rows.length ? draw(rows.slice(0, n)) : h('p.note', '条件に合う商品はありません。'), rows.length > n ? btn(`もっと見る（残り${rows.length - n}品）`, () => { n += step * 2; go2(); }, 'btn more') : '');
    go2(); return box;
  }
  const viewToggle = () => chips([['card', 'カード'], ['table', '表']], ST.view, (k) => { ST.view = k; savePref(); render(); }, '表示形式');
  const listView = (rows) => paged(rows, ST.view === 'table' ? 30 : 12, (r) => ST.view === 'table' ? actTable(r) : h('div.cards', r.map(actCard)));

  // ================= KPI =================
  function kpiOf(sc) {
    const T = L.aggP(sc, ST.per), [ci, pj] = L.cmp(), C = L.aggP(sc, ci), P = pj == null ? null : L.aggP(sc, pj);
    const rl = Array.from({length: Math.max(1, N - 6)}, (_, i) => L.agg(sc, i, i + 7));
    const vs = P ? `${L.PERIODS[ci]['期間']} と ${L.PERIODS[pj]['期間']} の比較` : '';
    const mk = (k, v, get, good, isRate, sub, warn) => {
      let d = null, tone = 'muted', tx = '比較できる前の期間なし';
      if (P) { const a = get(C), b = get(P); d = !U.ok(a) || !U.ok(b) ? null : isRate ? a - b : div(a - b, Math.abs(b)); const small = d == null || Math.abs(d) < (isRate ? 0.002 : 0.01); tone = small ? 'muted' : (d > 0) === good ? 'good' : 'bad'; if (warn && tone === 'good' && warn(C, P)) tone = 'warn'; tx = `${isRate ? '前週差 ' + f.spt(d) : '前週比 ' + f.spct(d)}${small && d != null ? '（横ばい）' : tone === 'warn' ? '（品切れ増に注意）' : tone === 'good' ? '（良化）' : tone === 'bad' ? '（悪化）' : ''}`; }
      return h('div.kpi', {title: vs}, h('div.k', k), h('div.v', v), h('div.d', h('span', {class: tone}, tx)), sub ? h('div.d', sub) : null, U.spark(rl.map(get), tone === 'good' ? '#15803d' : tone === 'bad' ? '#c81e1e' : '#64748b'));
    };
    return {T, mk};
  }
  function kpiRow(sc) {
    const {T, mk} = kpiOf(sc);
    const act = sc.filter(isAct), gs = groupsIn(), g = gainOf(act) + gainG(gs), rate = h('span', '検証の結果を計算しています'), lessW = (c, p) => c.lgd[1] > p.lgd[1] * 1.1;   // 廃棄は減ったが売り逃しが増えたときは「良化」と言い切らない
    return h('div.kpis', {id: 'kpis'},
      h('div.kpi.main', h('div.k', '荒利益改善見込額（推奨をすべて実行した場合）'), h('div.v', `${f.syen(g)}`, h('span.d', ` /${ctx.days}日`)), h('div.d', `商品別${act.length}品${gs.length ? `と、まとめて減らす${gs.length}件` : ''}の合計・1日あたり${f.syen(g / ctx.days)}。`, later(rate, () => { const r = btRate(); rate.textContent = r == null ? '' : `検証では見込みの${f.pct(Math.max(0, r), 0)}が実現`; }))),
      mk('1日平均 販売高', f.yen(T.yd), (o) => o.yd, true, false),
      mk('1日平均 荒利益高', f.yen(T.gd), (o) => o.gd, true, false),
      mk('荒利益率', f.pct(T.gr), (o) => o.gr, true, true),
      mk('1日平均 廃棄高', f.yen(T.wd), (o) => o.wd, false, false, `原価では ${f.yen(T.cd)}`, lessW),
      mk('廃棄率', f.pct(T.wr), (o) => o.wr, false, true, '廃棄数÷（販売数＋廃棄数）', lessW),
      mk('機会損失推定額（1日・売上）', f.yen(T.lyd[1]), (o) => o.lyd[1], false, false, `荒利益では ${f.yen(T.lgd[1])}（範囲 ${f.yen(T.lgd[0])}〜${f.yen(T.lgd[2])}）`),
      (() => { const e = mk('1日平均 売変III（値引＋廃棄）', f.yen(T.bd), (o) => o.bd, false, false, `推定値引 ${f.yen(T.dcd)}＋廃棄 ${f.yen(T.wd)}・売変III率 ${f.pct(T.br)}`, lessW); e.classList.add('wide'); e.append(btn('内訳とチャンスを見る', () => go('bai'), 'link')); return e; })());
  }
  function moreKpi(sc) {
    const T = L.aggP(sc, ST.per), K = L.cust(ST.per), noW = T.g + T.cost;
    return h('details', h('summary', 'その他の指標'), h('div.panel', kv([['1日平均 客数（店舗全体）', f.n0(K.perDay) + '人'], ['客1人あたり AICO販売高', f.yen(div(T.y, K.n))], ['客1,000人あたり 廃棄高', f.yen(div(T.wy, K.n / 1000))], ['廃棄高÷販売高', f.pct(div(T.wy, T.y), 2)], ['廃棄がない場合の荒利益率', f.pct(div(noW, T.y))], ['推定値引額', f.yen(T.dc)], ['推定値引率', f.pct(T.dr)], ['販売数', f.n0(T.s) + '個'], ['仕入数', f.n0(T.b) + '個'], ['廃棄数', f.n0(T.w) + '個']])));
  }

  // ================= 分析コメント =================
  /** quick：答え合わせがまだのとき、その一文を省いてすぐ返す（見出しだけが必要な場面で使う） */
  function report(sc, quick) {
    const [ci, pj] = L.cmp(), C = L.aggP(sc, ci), P = pj == null ? null : L.aggP(sc, pj), T = L.aggP(sc, 'all'), act = sc.filter(isAct).sort(byPrio), chk = sc.filter((x) => x.rec.type === 'check').sort((a, b) => b.rec.potential - a.rec.potential);
    const cn = L.PERIODS[ci]['期間'], pn = P ? L.PERIODS[pj]['期間'] : '', S = [], cp = (a, b) => f.spct(div(a - b, Math.abs(b)));
    if (!sc.length || !T.y) return {title: '', head: 'この条件に当てはまるデータがありません', sub: '', secs: [], text: ''};
    // 1 現状
    S.push(['店舗の現状', [`${cn}の1日平均は、販売高${f.yen(C.yd)}、荒利益高${f.yen(C.gd)}（荒利益率${f.pct(C.gr)}）、廃棄高${f.yen(C.wd)}（廃棄率${f.pct(C.wr)}）、値引を含む売変IIIは${f.yen(C.bd)}（売変III率${f.pct(C.br)}、値引は推定）です。` + (P ? `前の期間（${pn}）と比べて、販売高は${cp(C.yd, P.yd)}、荒利益高は${cp(C.gd, P.gd)}、廃棄高は${cp(C.wd, P.wd)}でした。` : '')]]);
    // 2 問題
    const cost = C.cd, lost = C.lgd[1], main = lost >= cost ? 'lost' : 'waste';
    let head, sub;
    if (lost + cost < 1) { head = '大きな問題は見つかっていません'; sub = '現在の発注を続けてください。'; }
    else if (main === 'lost') { head = '品切れによる売り逃しが、廃棄より大きな課題です'; sub = `直近の荒利益への影響は、売り逃しが1日${f.yen(lost)}（推定）、廃棄が1日${f.yen(cost)}（原価）です。`; }
    else { head = '廃棄による損失が、品切れの売り逃しより大きな課題です'; sub = `直近の荒利益への影響は、廃棄が1日${f.yen(cost)}（原価）、売り逃しが1日${f.yen(lost)}（推定）です。`; }
    const worse = []; if (P) { if (C.wd > P.wd * 1.15 && C.wd - P.wd > 100) worse.push(`廃棄高が前週から${cp(C.wd, P.wd)}と増えています`); if (C.yd < P.yd * 0.95) worse.push(`販売高が前週から${cp(C.yd, P.yd)}と下がっています`); if (C.bd > P.bd * 1.15 && C.bd - P.bd > 300) worse.push(`売変III（値引＋廃棄）が前週から${cp(C.bd, P.bd)}と増えています`); if (lost > P.lgd[1] * 1.15) worse.push(`売り逃し（推定）が前週から${cp(lost, P.lgd[1])}と増えています`); }
    S.push(['最も重要な問題', [`${head}。${sub}` + (worse.length ? `また、${worse.join('。')}。` : '')]]);
    if (P && !ST.store) {   // 全店表示では、悪化が目立つ店舗を名指しする
      const w = STORES.map((s) => { const q = sc.filter((x) => x.st === s), a = L.aggP(q, ci).wd, b = L.aggP(q, pj).wd; return {s, a, b, r: div(a - b, b)}; }).filter((q) => q.r > 0.2 && q.a - q.b > 300).sort((a, b) => b.r - a.r)[0];
      const v = STORES.map((s) => { const q = sc.filter((x) => x.st === s), a = L.aggP(q, ci).bd, b = L.aggP(q, pj).bd; return {s, a, b, r: div(a - b, b)}; }).filter((q) => q.r > 0.2 && q.a - q.b > 600).sort((a, b) => b.r - a.r)[0];
      if (v) S[1][1].push(`${sh(v.s)}は売変III（値引＋廃棄）が前週比${f.spct(v.r)}（1日${f.yen(v.b)}→${f.yen(v.a)}）と増えています。`);
      if (w) { const t = `${sh(w.s)}は廃棄高が前週比${f.spct(w.r)}（1日${f.yen(w.b)}→${f.yen(w.a)}）と悪化しています。`; worse.push(t.slice(0, -1)); S[1][1].push(t); }
    }
    // 3 原因・傾向（数字で確認できることだけ）
    const cause = [];
    const top = (get, lb, unit) => { const g = L.groupsOf('cat', sc).map((c) => [c, sum(sc.filter((x) => x.cat === c).map(get))]).sort((a, b) => b[1] - a[1]), t = sum(g.map((x) => x[1])); if (t > 0 && g.length > 1) cause.push(`${lb}は${g.slice(0, 2).map(([c, v]) => `「${c}」${f.pct(v / t, 0)}`).join('、')}に集まっています${unit}。`); };
    top((x) => x.wasteCost, '廃棄の原価', ''); top((x) => x.lostGross[1], '売り逃しの推定額', '');
    const wd = DOW.map((d, w) => ({d, v: sum(sc.map((x) => x.DW[w]['廃棄高'])) / ctx.dates.filter((q) => E.dowOf(q) === w).length})).sort((a, b) => b.v - a.v), av = sum(wd.map((x) => x.v)) / 7;
    if (av > 0 && wd[0].v > av * 1.2) cause.push(`曜日別では${wd[0].d}曜の廃棄高が1日${f.yen(wd[0].v)}と最も多く、平均の${f.n1(wd[0].v / av)}倍です。`);
    const so = sc.flatMap((x) => x.W.filter((d) => d.t != null && d.t < 1020 && d.s > 0)), rs = so.filter((d) => d.restock).length;
    if (so.length >= 10) cause.push(`17時前の品切れは延べ${f.n0(so.length)}件ありますが、うち${f.pct(rs / so.length, 0)}は当日中に補充されています。売り逃しとして重く見るのは、品切れのまま閉店した残りの分です。`);
    if (ST.store) { const e = sc.filter((x) => x.rec.type === 'ended'), v = sum(e.map((x) => x.wasteCost)), t = sum(sc.map((x) => x.wasteCost)); if (t > 0 && v / t > 0.2) cause.push(`廃棄の原価の${f.pct(v / t, 0)}は、直近1週間に発注のない商品（販売終了・期間限定の可能性）によるものです。`); }
    S.push(['データから確認できる傾向', cause.length ? cause : ['特定の分類・曜日への目立った偏りは確認できません。']]);
    // 4 アクション
    const seen = new Set(), pick = act.filter((x) => { const k = x.name; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
    S.push(['具体的な改善アクション', pick.length ? pick.map((x, i) => `${i + 1}. ${ST.store ? '' : `【${sh(x.st)}】`}${x.name}：${x.rec.text}。${x.rec.reasons[0]}。`) : ['発注数の増減を勧められるだけの根拠がある商品はありません。下の要確認商品の売場を見てください。']]);
    const gs = groupsIn();
    gs.forEach((g) => S[3][1].push(`まとめて減らす：${ST.store ? '' : `【${sh(g.st)}】`}${g.cat}の${dayOf(g)}の納品を、対象${g.items.length}品で1個ずつ減らします（見込み${f.syen(g.gain)}/${ctx.days}日）。`));
    if (chk.length) S[3][1].push(`数値を決める前に確認したい商品：${chk.slice(0, 3).map((x) => `${ST.store ? '' : `【${sh(x.st)}】`}${x.name}`).join('、')}。`);
    // 5 見込み
    const g = gainOf(act) + gainG(gs), rt = quick && !BT ? null : btRate();
    S.push(['改善効果の見込み', [act.length + gs.length ? `商品別の提案${act.length}品${gs.length ? `と、まとめて減らす${gs.length}件` : ''}をすべて実行した場合、荒利益は${ctx.days}日間で${f.syen(g)}（1日${f.syen(g / ctx.days)}）の見込みです。${rt != null ? `過去2週間での検証では、実現したのは見込みの約${f.pct(Math.max(0, rt), 0)}でした。控えめに見てください。` : ''}` : '現時点で金額として示せる見込みはありません。']]);
    // 6 注意
    S.push(['データ不足・注意事項', [`対象は${f.md(ctx.range[0])}〜${f.md(ctx.range[1])}の${ctx.days}日間で、各曜日は${Math.floor(ctx.days / 7)}回分しかありません。曜日別の提案は小さく試し、2週間後に見直してください。`, '時間帯別の販売数、特売の予定、陳列量はデータにないため考慮できていません。機会損失と改善額はすべて推定値です。']]);
    const title = `【AICO単品 発注改善レポート】${scopeLabel()}（${f.md(ctx.range[0])}〜${f.md(ctx.range[1])}）`;
    return {title, head, sub: sub + (worse.length ? worse[0] + '。' : ''), secs: S, text: [title, ...S.map(([t, l], i) => `\n${i + 1}. ${t}\n${l.join('\n')}`)].join('\n')};
  }
  const reportBox = (R) => h('div.panel.rep', R.secs.map(([t, l], i) => [h('h3', `${i + 1}. ${t}`), l.map((p) => h('p', p))]), h('div.row', {style: 'margin-top:12px'}, btn('レポートをコピー', () => U.copy(R.text), 'btn.pri')));

  // ================= ホーム =================
  const storePicker = () => h('section.hero', h('div', h('h2', 'どの店舗を見ますか？'), h('p', '選んだ店舗はこのブラウザに記憶され、次回からすぐに開きます。')), h('div.menu', STORES.map((s) => btn(sh(s), () => { ST.store = s; savePref(); render(); }))));
  function home() {
    if (ST.mode === 'store' && !ST.store) return [storePicker()];
    const sc = L.scope(), R = report(sc, true), rep = h('div'), act = sc.filter(isAct).sort(byPrio), n = (t) => sc.filter((x) => x.rec.type === t).length, to = (t) => () => { AF.t = t; go('actions'); };
    const out = [h('section.hero', h('div', h('p.small', `${scopeLabel()}｜${f.md(ctx.range[1])}までのデータ`), h('h2', R.head), h('p', R.sub)),
      h('div.cnts', [['inc', '増やす'], ['dec', '減らす'], ['dow', '振り替え'], ['check', '要確認']].map(([t, l]) => h('button', {type: 'button', class: t, onclick: to(t)}, h('b', n(t)), l)))),
    kpiRow(sc)];
    const first = ST.mode === 'store' ? dayPlan(sc) : null, prio = sec('優先して対応する商品', `見込み額と信頼度の高い順。${ctx.days}日間の実績から計算`, act.length ? h('div.cards', act.slice(0, 6).map(actCard)) : h('p.note', '数値で提案できる商品はありません。「要確認」の商品を見てください。'), act.length > 6 ? btn(`すべてのアクション（${act.length}品）`, to('all'), 'btn more') : null);
    out.push(...(first ? [prio, first] : [prio]), groupSec(groupsIn()));
    if (ST.mode === 'sc' && !ST.store) out.push(sec('店舗の改善優先度', '押すとその店舗に切り替わります', storeTable()));
    if (ST.mode === 'store') out.push(sec('対応状況', null, progress(sc)));
    out.push(sec('分析レポート', 'そのまま店舗に共有できます', later(rep, () => U.put(rep, reportBox(report(sc))))), sec('店舗別の推移', null, L.trend()), moreKpi(sc));
    return out;
  }
  /** 選んだ曜日に発注を変える商品（曜日は納品＝仕入計上日の曜日） */
  function dayPlan(sc) {
    const box = h('div.stack');
    const row = (x) => { const [c, t] = cellOf(x, ST.dow), b = x.dow[ST.dow].buy, p = x.rec.plan[ST.dow]; return h('div.dp', h('div', nameBtn(x), h('div.meta', `${ST.store ? x.cat : sh(x.st)}・いつも平均${f.n1(b)}個 → ${p === 'skip' ? '発注なし' : U.ok(b) ? f.n1(Math.max(0, b + p)) + '個' : '—'}`)), h('span.cell', {class: c}, t)); };
    const grow = (g) => h('div.dp', h('div', btn(`${g.cat}（${g.items.length}品まとめて）`, () => { AF.t = 'group'; go('actions'); }, 'nm'), h('div.meta', `${ST.store ? '' : sh(g.st) + '・'}対象品を1個ずつ減らす`)), h('span.cell.dn', '−1'));
    const draw = () => { const gs = groupsIn().filter((g) => g.plan[ST.dow]), rows = sc.filter((x) => x.rec.plan[ST.dow]).sort(byPrio); U.put(box, chips(DOW.map((d, i) => [i, d]), ST.dow, (k) => { ST.dow = k; draw(); }, '曜日'), gs.length ? h('div.dps', gs.map(grow)) : null, rows.length ? paged(rows, 10, (r) => h('div.dps', r.map(row))) : gs.length ? null : h('p.note', `${DOW[ST.dow]}曜に発注を変える提案はありません。いつもどおりの発注で問題ありません。`)); };
    draw(); return sec('曜日ごとの発注調整', '曜日は納品日（仕入が計上された日）の曜日です。初期表示は今日の曜日', box);
  }
  const progress = (sc) => { const a = sc.filter(isAct), gs = groupsIn(), c = STATUS.map((_, i) => [...sc, ...gs].filter((x) => (i ? statusOf(x) === i : (!x.rec || isAct(x)) && !statusOf(x))).length); return h('div.panel', h('div.kv', c.map((v, i) => h('div', h('dt', STATUS[i]), h('dd', v + '件')))), h('p.small.muted', `商品別の提案${a.length}品、まとめて減らす提案${gs.length}件。対応状況はこのブラウザにだけ保存されます。`), ST.page === 'pdca' ? null : btn('効果検証を開く', () => go('pdca'), 'link')); };

  // ================= アクション =================
  const AF = {t: 'all', sort: 'prio', conf: '', st: '', q: ''};
  function actions() {
    const sc = L.scope(), gs = groupsIn(), n = (t) => sc.filter((x) => t === 'all' ? isAct(x) : x.rec.type === t).length;
    let r = sc.filter((x) => AF.t === 'all' ? isAct(x) : x.rec.type === AF.t);
    if (AF.conf) r = r.filter((x) => x.rec.conf >= +AF.conf);
    if (AF.st !== '') r = r.filter((x) => statusOf(x) === +AF.st);
    const k = {prio: null, gain: (x) => x.rec.gain || x.rec.potential, waste: (x) => AF.t === 'check' ? x.wasteCost : x.rec.sim ? x.rec.sim.std.gWaste : 0, lost: (x) => AF.t === 'check' ? x.lostGross[1] : x.rec.sim ? x.rec.sim.std.gSale : 0, conf: (x) => x.rec.conf}[AF.sort];
    r.sort(k ? (a, b) => k(b) - k(a) : byPrio);
    const set = (p, v) => { AF[p] = v; render(); };
    const all = n('all') + gs.length;
    return [sec('発注改善アクションセンター', `${scopeLabel()}。直近${ctx.days}日の実績で「変えた場合の荒利益」を計算し、ばらつきを割り引いてもプラスになるものだけを提案しています`,
      chips([['all', `提案すべて ${all}`], ['inc', `▲ 増やす ${n('inc')}`, 'inc'], ['dec', `▼ 減らす ${n('dec')}`, 'dec'], ['group', `▼ まとめて減らす ${gs.length}`, 'dec'], ['dow', `⇄ 振り替え ${n('dow')}`, 'dow'], ['check', `？ 要確認 ${n('check')}`]], AF.t, (v) => set('t', v), 'アクションの種類'),
      AF.t === 'group' ? null : h('div.row', select([['prio', '優先度順'], ['gain', '改善額順'], ['lost', '売り逃し改善順'], ['waste', '廃棄削減順'], ['conf', '信頼度順']], AF.sort, (v) => set('sort', v), '並び替え'), AF.t === 'check' ? null : select([['', '信頼度：すべて'], ['2', '中以上'], ['3', '高のみ']], AF.conf, (v) => set('conf', v), '信頼度'), select([['', '対応状況：すべて'], ...STATUS.map((t, i) => [String(i), t])], AF.st, (v) => set('st', v), '対応状況'), viewToggle()),
      AF.t === 'check' ? h('p.note.w', 'データだけでは増減を決められない商品です。「影響額の目安」は、廃棄の原価・在庫に連動する値引・売り逃しの推定の合計で、改善できる金額ではありません。売場や特売の事情を確認してください。') : h('p.note', `見込みは控えめに割り引いた額です。「売り逃しの改善」「廃棄の増減」「値引の増減」は1回の計算で同時に出しているため、足しても二重計上にはなりません。原価率が約${f.pct(1 - (() => { const t = L.aggP(ITEMS, 'all'); return (t.g + t.cost) / t.y; })(), 0)}のため、増やした1個はおよそ3回に2回以上売れないと利益になりません。`),
      AF.t === 'group' ? (gs.length ? h('div.cards', gs.map(groupCard)) : h('p.note', 'カテゴリでまとめて減らせる曜日は見つかりませんでした。'))
        : [(AF.t === 'all' || AF.t === 'dec') && gs.length ? [h('h3', `カテゴリでまとめて減らす（${gs.length}件）`), groupRows(gs), h('h3', '商品ごとの提案')] : null, listView(r)])];
  }

  // ================= 曜日計画 =================
  const WF = {t: 'act'};
  function week() {
    const sc = L.scope(), r = sc.filter((x) => WF.t === 'act' ? isAct(x) : isAct(x) && x.rec.type === WF.t).sort(byPrio), shift = sc.filter((x) => x.rec.shift && x.rec.type !== 'dow').sort((a, b) => b.rec.shift.s.gain - a.rec.shift.s.gain);
    const tbl = (rows) => table([['商品', 'l'], ['店舗', 'l'], ...DOW.map((d) => [d, 'c']), ['週の合計'], ['荒利益改善'], ['信頼度', 'l']], rows.map((x) => h('tr', h('td.w', nameBtn(x)), h('td.l', sh(x.st)), DOW.map((_, w) => { const [c, t] = cellOf(x, w); return h('td.c', h('span.cell', {class: c}, t)); }), h('td.n', f.sn1(x.rec.sim.std.dBuy / ctx.days * 7)), h('td.n', h('b', f.syen(x.rec.gain))), h('td.l', CONF[x.rec.conf]))), {label: '曜日別発注計画'});
    const card = (x) => h('article.card', h('div.hd', h('div', nameBtn(x), h('div.meta', `${sh(x.st)}・信頼度 ${CONF[x.rec.conf]}・${f.syen(x.rec.gain)}/${ctx.days}日`)), h('span.pr.p' + x.rec.prio, PRIO[x.rec.prio])), weekStrip(x));
    return [dayPlan(sc),
      sec('曜日別発注計画', '青＝増やす、橙＝減らす、灰＝現状維持。「要確認」はその曜日の発注が3日未満', h('div.row', chips([['act', 'すべて'], ['inc', '増やす', 'inc'], ['dec', '減らす', 'dec'], ['dow', '振り替え', 'dow']], WF.t, (k) => { WF.t = k; render(); }, '種類'), viewToggle()), paged(r, 20, (q) => ST.view === 'table' ? tbl(q) : h('div.cards', q.map(card)))),
      sec('総発注数を変えずに、曜日の振り替えで改善できる可能性がある商品', '1個減らす曜日と1個増やす曜日の組み合わせ。各曜日4回程度の実績しかないため、推奨ではなく「試す候補」です', shift.length ? h('div.cards', shift.slice(0, 9).map((x) => { const q = x.rec.shift; return h('article.card', h('div.hd', h('div', nameBtn(x), h('div.meta', sh(x.st))), h('span.pr', '候補')), h('div.rec.dow', h('div.t', `⇄ ${DOW[q.from]}曜 −1個 → ${DOW[q.to]}曜 ＋1個`), h('div.gain', h('b', f.syen(q.s.gain)), '割引前の見込み')), h('p.why', `${DOW[q.from]}曜は${q.wasteDays}回廃棄、${DOW[q.to]}曜は${q.out}回品切れのまま閉店しています。`), btn('シミュレーションする', () => openItem(x, q.plan), 'link')); })) : h('p.note', 'この条件では見つかりませんでした。')),
      sec('曜日別ヒートマップ', '色が濃いほど値が大きい。青は量、橙は廃棄・品切れ', L.heat()), sec('天気・気温と客数・廃棄', null, L.weather())];
  }

  // ================= 商品一覧 =================
  const IF = {q: '', t: '', sort: 'y'};
  function items() {
    const box = h('div');
    const draw = () => {
      const q = IF.q.trim().normalize('NFKC').toLowerCase(), k = {y: (x) => x.y, g: (x) => x.g, waste: (x) => x.wasteCost, bai: (x) => x.baihen, lost: (x) => x.lostGross[1], wr: (x) => E.wasteRate(x.sale, x.waste) ?? 0, low: (x) => -x.g}[IF.sort];
      const r = L.scope().filter((x) => (!IF.t || (IF.t === 'new' ? x.isNew : IF.t === 'promo' ? x.promoShare >= ctx.P.promoShare : x.rec.type === IF.t)) && (!q || x.name.normalize('NFKC').toLowerCase().includes(q))).sort((a, b) => k(b) - k(a));
      U.put(box, h('p.small.muted', `${r.length}品`), paged(r, 30, (p) => ST.view === 'table' ? table([['商品', 'l'], ['店舗', 'l'], ['推奨', 'l'], ['販売数'], ['販売高'], ['荒利益高'], ['荒利益率'], ['売価'], ['原価'], ['廃棄数'], ['廃棄率'], ['推定値引額'], ['売変III'], ['品切れ閉店'], ['発注日']], p.map((x) => h('tr', h('td.w', nameBtn(x), h('div.meta', x.cls)), h('td.l', sh(x.st)), h('td.l', badge(x)), h('td.n', f.n0(x.sale)), h('td.n', f.yen(x.y)), h('td.n', {class: x.g < 0 ? 'bad' : ''}, f.yen(x.g)), h('td.n', f.pct(div(x.g, x.y))), h('td.n', f.yen(x.price)), h('td.n', f.yen(x.cost)), h('td.n', x.waste), h('td.n', f.pct(E.wasteRate(x.sale, x.waste))), h('td.n', f.yen(x.disc)), h('td.n', f.yen(x.baihen)), h('td.n', x.outDays + '日'), h('td.n', x.orderDays + '日'))), {label: '商品一覧'})
        : h('div.cards', p.map((x) => h('article.card', h('div.hd', h('div', nameBtn(x), h('div.meta', `${sh(x.st)}・${x.cat}`)), badge(x)), kv([['販売数', f.n0(x.sale) + '個'], ['廃棄数（率）', `${x.waste}個（${f.pct(E.wasteRate(x.sale, x.waste))}）`], ['荒利益高', f.yen(x.g)], ['品切れ閉店', `${x.outDays}日/${x.orderDays}発注日`]]))))));
    };
    let t; const inp = h('input', {type: 'search', placeholder: '商品名で検索', 'aria-label': '商品名で検索', value: IF.q, oninput: () => { IF.q = inp.value; clearTimeout(t); t = setTimeout(draw, 160); }});
    draw();
    return [sec('商品を探す', `${scopeLabel()}。現状維持の商品も含みます。商品名を押すと詳細分析が開きます`, h('div.row', inp, select([['y', '販売高順'], ['g', '荒利益高順'], ['low', '荒利益が低い順'], ['waste', '廃棄の原価順'], ['bai', '売変III順'], ['lost', '機会損失推定順'], ['wr', '廃棄率順']], IF.sort, (v) => { IF.sort = v; draw(); }, '並び替え'), viewToggle()),
      (() => { const c = h('div'), d2 = () => U.put(c, chips([['', 'すべて'], ['inc', '増やす', 'inc'], ['dec', '減らす', 'dec'], ['dow', '振り替え', 'dow'], ['check', '要確認'], ['keep', '現状維持'], ['ended', '直近の発注なし'], ['new', '新商品'], ['promo', '値引き・特売が多い']], IF.t, (v) => { IF.t = v; d2(); draw(); }, '種類')); d2(); return c; })(), box)];
  }

  // ================= 商品詳細 =================
  let PRESET = null;
  function openItem(x, plan) { ST.item = x.key; PRESET = plan || null; go('item'); }
  function item() {
    const x = KEY.get(ST.item); if (!x) return [h('p.note', '商品が見つかりません。')];
    const R = x.rec, a = isAct(x), xs = x.W.map((d) => f.md(d.date)), others = ITEMS.filter((o) => o.name === x.name), wr = E.wasteRate(x.sale, x.waste), rain = new Set(L.DAYS.filter((d) => d['店舗名'] === x.st && d['降水量'] >= 1).map((d) => d['日付']));
    const chart = (fn) => { const c = h('div.chart'); return U.lazy(c, fn); };
    const lg = (l) => h('div.lg', l.map(([c, t, s]) => h('span', s ? h(s) : U.dot(c), t))), BL = '#2563eb', OR = '#d9480f';
    const calc = [`売価 ${f.yen(x.price)}（値引き込みの平均）、原価 ${f.yen(x.cost)}（${x.costKnown ? '販売高と荒利益高から逆算した実額' : '分類平均からの推定'}）。1個売れると ${f.syen(x.margin)}、1個廃棄すると ${f.syen(-x.cost)}。増やした1個は ${f.pct(div(x.cost, x.price), 0)} 以上の確率で売れないと利益になりません。`,
      `需要の推定：売場にあった時間あたりの販売数から、1日平均 ${f.n1(x.lam)}個。品切れのまま閉店した${x.outDays}日は、品切れ時刻までを売場にあった時間として数えています。`,
      `機会損失推定額：${f.yen(x.lostYen[1])}（売上）、荒利益で ${f.yen(x.lostGross[1])}（範囲 ${f.yen(x.lostGross[0])}〜${f.yen(x.lostGross[2])}）。品切れ後に補充された${x.restockDays}日は、標準の推定では0としています。`,
      `売変III：値引 ${f.yen(x.disc)}（推定）＋廃棄 ${f.yen(x.wy)}＝${f.yen(x.baihen)}。値引のうち、前日からの在庫に連動するとみられるのは ${f.yen(x.discStock)}、全店セールの日の分は ${f.yen(x.discSale)}。前日からの在庫を1個売るごとに、値引が約${f.yen(x.mark)}増えると見込んで計算しています。`];
    if (a) { const s = R.sim.std, p = parts(x); calc.push(`推奨どおりに${ctx.days}日間をなぞり直すと、発注${f.sn1(s.dBuy)}個、販売${f.sn1(s.dSale)}個、廃棄${f.sn1(s.dWaste)}個。`, `荒利益：売り逃しの改善 ${f.syen(p.sale)}、廃棄の増減（原価）${f.syen(p.waste)}、値引の増減 ${f.syen(p.mark)}、日ごとのばらつきと直近の傾向による割引 ${f.syen(p.adj)}、合計 ${f.syen(p.total)}。`); }
    const peers = ITEMS.filter((o) => o.st === x.st && o.scl === x.scl && o !== x && o.sale > 0), oi = x.W.filter((d) => d.out && d.t < 1020).map((d) => d.i), ni = x.W.filter((d) => d.t == null && d.exp > 0).map((d) => d.i), ps = (ix) => ix.length ? sum(ix.map((i) => sum(peers.map((o) => o.D[i].s)))) / ix.length : null;
    const sim = h('div'); sim.append(simulator(x, PRESET || (a ? R.plan : E.emptyPlan())));
    return [h('div.row', btn('← 戻る', () => history.length > 1 ? history.back() : go('items'), 'btn'), select([...others.map((o) => [o.key, `${sh(o.st)}で見る`])], x.key, (v) => openItem(KEY.get(v)), '店舗を切り替え'), statusSel(x)),
      h('section.hero', h('div', h('p.small', `${sh(x.st)}・${x.dept}・${x.cls}・${x.scl}`), h('h2', x.name), h('div.row', x.isNew ? h('span.tag', '新商品') : null, x.ended ? h('span.tag', '直近7日の発注なし') : null, x.promoShare >= ctx.P.promoShare ? h('span.tag', `販売日の${f.pct(x.promoShare, 0)}が値引き・特売`) : null)),
        h('div.rec.' + R.type, h('div.t', `${TYPE[R.type][0]} ${R.text}`), h('div.now', a ? `信頼度 ${CONF[R.conf]}・優先度 ${PRIO[R.prio]}・廃棄リスク ${RISK[R.risk]}` : `1日平均の発注 ${f.n1(x.avgBuy)}個`), a ? h('div.gain', h('b', f.syen(R.gain)), `荒利益/${ctx.days}日`) : null)),
      sec('推奨内容と計算根拠', null, h('div.panel.stack', h('p', R.reasons.length ? R.reasons.join('。') : '廃棄・品切れとも、発注を変えるほどの問題は見つかっていません。'), weekStrip(x), x.group ? h('p.note', `カテゴリでまとめて減らす対象です。${dayOf(x.group)}の納品を1個減らします。${x.group.cat}${x.group.items.length}品の合計で判断した提案で、この商品だけの根拠ではありません。`) : null, R.notes.length ? h('ul.list.small', R.notes.map((t) => h('li', t))) : null, h('details', {open: true}, h('summary', '計算根拠'), h('ul.list', calc.map((t) => h('li', t)))))),
      h('div.panel', kv([['販売数', f.n0(x.sale) + '個'], ['仕入数', f.n0(x.buy) + '個'], ['廃棄数（率）', `${x.waste}個（${f.pct(wr)}）`], ['販売高', f.yen(x.y)], ['荒利益高', f.yen(x.g)], ['荒利益率', f.pct(div(x.g, x.y))], ['廃棄高（売価）', f.yen(x.wy)], ['廃棄の原価', f.yen(x.wasteCost)], ['推定値引額（率）', `${f.yen(x.disc)}（${f.pct(x.discRate)}）`], ['売変III（率）', `${f.yen(x.baihen)}（${f.pct(x.baiRate)}）`], ['機会損失推定額（売上）', f.yen(x.lostYen[1])], ['発注した日', x.orderDays + '日'], ['品切れのまま閉店', x.outDays + '日'], ['品切れ後に補充', x.restockDays + '日']])),
      sec('日別の販売・仕入・廃棄', '黒い横線が仕入数。棒が横線より低い日は在庫が増え、高い日は前日までの在庫も売れています。日付の下の「雨」は雨の日、「値」は値引き・特売で売れた日', h('div.panel', lg([[BL, '販売数'], [OR, '廃棄数'], ['', '仕入数', 'i.dash']]), chart((c) => U.bars(c, {title: '日別の販売数・廃棄数・仕入数', xs, series: [{name: '販売数', color: BL, v: x.W.map((d) => d.s)}, {name: '廃棄数', color: OR, v: x.W.map((d) => d.w)}], mark: {name: '仕入数', v: x.W.map((d) => d.b)}, fmt: (v) => v + '個', foot: x.W.map((d) => rain.has(d.date) ? '雨' : d.promo ? '値' : ''),
        extra: (i) => { const d = x.W[i]; return [`${DOW[d.dow]}曜・閉店時在庫 ${d.close}個${d.dc > 0 ? `・値引 ${f.yen(d.dc)}（推定${d.sale ? '、全店セールの日' : ''}）` : ''}${rain.has(d.date) ? '・雨' : ''}`, d.t != null ? `${f.hm(d.t)} 品切れ（${d.out ? 'そのまま閉店' : '後で補充'}）` : '品切れなし']; }})))),
      sec('品切れの発生時刻', '塗りつぶしは品切れのまま閉店、白抜きは後で補充された日', h('div.panel', chart((c) => U.times(c, {title: '品切れ時刻', xs, color: '#6d28d9', pts: x.W.map((d, i) => ({i, t: d.t, out: d.out})).filter((p) => p.t != null)})))),
      sec('曜日別の実績', '1日平均。各曜日は4回程度の実績です', h('div.panel', lg([[BL, '販売数'], [OR, '廃棄数'], ['', '仕入数（発注した日の平均）', 'i.dash']]), chart((c) => U.bars(c, {title: '曜日別の平均', xs: DOW, series: [{name: '販売数', color: BL, v: x.dow.map((d) => d.sale)}, {name: '廃棄数', color: OR, v: x.dow.map((d) => d.waste / d.days)}], mark: {name: '仕入数', v: x.dow.map((d) => d.buy)}, fmt: (v) => f.n1(v) + '個', extra: (i) => [`発注 ${x.dow[i].n}日・廃棄 ${x.dow[i].wasteDays}日・品切れ閉店 ${x.dow[i].out}日`]}))),
        table([['', 'l'], ...DOW.map((d) => [d])], [['平均販売数', (d) => f.n1(d.sale)], ['平均仕入数（発注日）', (d) => f.n1(d.buy)], ['廃棄数の合計', (d) => d.waste], ['廃棄が出た日', (d) => d.wasteDays + '日'], ['品切れのまま閉店', (d) => d.out + '日'], ['発注した日', (d) => d.n + '日']].map(([t, g]) => h('tr', h('td.l', t), x.dow.map((d) => h('td.n', g(d))))), {label: '曜日別の実績'})),
      sec('荒利益の推移', '1日ごとの荒利益高。廃棄の原価を引いた後の金額なので、廃棄が多い日はマイナスになります', h('div.panel', chart((c) => U.bars(c, {title: '荒利益高の推移', xs, series: [{name: '荒利益高', color: (v) => v < 0 ? '#c81e1e' : '#15803d', v: x.W.map((d) => d.row ? d.g : null)}], fmt: f.yen, tick: f.n0})))),
      sec('発注変更シミュレーター', '曜日ごとに増減数を変えて、効果を比べられます', sim),
      others.length > 1 ? sec('同じ商品の店舗比較', '店舗名を押すと、その店舗の詳細に移ります', table([['店舗', 'l'], ['推奨', 'l'], ['1日平均発注'], ['販売数'], ['廃棄率'], ['品切れ閉店'], ['荒利益高'], ['荒利益率'], ['改善見込']], others.map((o) => h('tr', h('td.l', o === x ? h('b', sh(o.st) + '（表示中）') : btn(sh(o.st), () => openItem(o), 'nm')), h('td.l', badge(o)), h('td.n', f.n1(o.avgBuy)), h('td.n', f.n0(o.sale)), h('td.n', f.pct(E.wasteRate(o.sale, o.waste))), h('td.n', o.outDays + '日'), h('td.n', f.yen(o.g)), h('td.n', f.pct(div(o.g, o.y))), h('td.n', isAct(o) ? f.syen(o.rec.gain) : '—'))), {label: '店舗比較'})) : null,
      peers.length ? sec('類似商品の売れ行き（参考）', `同じ店舗・同じSUBCLASS「${x.scl}」のほかの商品`, h('div.panel', kv([['この商品が17時前から品切れの日', oi.length ? `${f.n1(ps(oi))}個/日（${oi.length}日）` : '該当日なし'], ['この商品に品切れがない日', ni.length ? `${f.n1(ps(ni))}個/日（${ni.length}日）` : '該当日なし']]), h('p.small.muted', '品切れの日にほかの商品が多く売れていれば、お客様が代わりの商品を買った可能性があり、実際の機会損失は推定より小さくなります。曜日や客数の差も含むため、参考値です。'))) : null];
  }

  // ================= 売変III（値引＋廃棄） =================
  const BF = {t: 'check'}, LOW = {rate: 0.03, out: 0.5};   // LOW：売変III率がこの値未満で、発注日のこの割合以上が品切れのまま閉店
  const BAI = {order: '発注で改善', group: 'まとめて減らす対象', item: '荒利益より売変IIIが大きい', gap: '他店より値引が多い', sale: '全店セール中心', ended: '販売終了・期間限定', keep: '目立った問題なし'};
  const baiWhy = (x) => ({order: () => `発注の提案があります（${x.rec.text}、見込み${f.syen(x.rec.gain)}）。`, group: () => `カテゴリでまとめて減らす対象です（${dayOf(x.group)}の納品を1個減らす）。`,
    item: () => '残った荒利益より、値引と廃棄の合計が大きい商品です。品ぞろえ、発注の間隔、見切りの始め方を確認してください。', gap: () => `値引率${f.pct(x.discRate)}に対し、ほかの店は平均${f.pct(x.peerRate)}です。見切りの時刻と値引額を、ほかの店と比べてください。`,
    sale: () => '値引の多くは全店で同じ日に出ています。発注では減らせない分です。', ended: () => '直近7日の発注がありません。次に似た商品を扱うときの参考にしてください。', keep: () => '今の発注を続けて問題ありません。'})[x.bai]();
  function baiPage() {
    const sc = L.scope(), {T, mk} = kpiOf(sc), t = (k, a = sc) => sum(a.map((x) => x[k])), all = t('baihen'), full = t('y') + t('disc'), act = sc.filter(isAct), gs = groupsIn(), end = sc.filter((x) => x.ended), endB = t('baihen', end), endY = t('y', end) + t('disc', end);
    if (!all) return [h('p.note', 'この条件では、値引も廃棄もありません。')];
    const per = `/${ctx.days}日`, linked = t('discStock'), rate = h('span', '検証の結果を計算しています。'), n = (k) => act.filter((x) => x.rec.type === k).length, gain = gainOf(act) + gainG(gs);
    const cut = sc.filter((x) => !x.ended && x.orderDays >= ctx.P.minOrderDays).map((x) => E.simulate(x, Array(7).fill(-1))), c = (k) => sum(cut.map((q) => q[k]));
    // 売変IIIが少なく、よく品切れする商品。毎日1個ずつ増やした場合の効果を3通りで見る
    const low = new Map(sc.filter((x) => !x.ended && x.orderDays >= ctx.P.minOrderDays && x.baiRate != null && x.baiRate < LOW.rate && x.outDays >= x.orderDays * LOW.out).map((x) => [x, ['low', 'std', 'high'].map((k) => E.simulate(x, Array(7).fill(1), k))])), lo = (i, k) => sum([...low.values()].map((q) => q[i][k]));
    const diff = E.storeDiff(ctx, sc), rows = STORES.filter((s) => !ST.store || s === ST.store).map((s) => { const a = sc.filter((x) => x.st === s); return {s, a, b: t('baihen', a), d: t('disc', a), w: t('wy', a), f: t('y', a) + t('disc', a), o: diff.find((q) => q.st === s)}; }).filter((q) => q.f > 0).sort((a, b) => b.b / b.f - a.b / a.f);
    const hi = diff.filter((q) => (!ST.store || q.st === ST.store) && q.diff > 5000 && q.diff > q.expect * 0.2).sort((a, b) => b.diff - a.diff)[0];
    const wk = Math.floor(ctx.days / 7), hiW = hi ? Array.from({length: wk}, (_, i) => E.storeDiff(ctx, sc, [ctx.days - 7 * (i + 1), ctx.days - 7 * i]).find((q) => q.st === hi.st).diff).filter((v) => v > 0).length : 0;   // 差が続いているか、一時的か
    const box = h('div.stack'), sets = {check: (x) => x.bai === 'item' || x.bai === 'gap', order: (x) => isAct(x) || !!x.group, low: (x) => low.has(x), ended: (x) => x.bai === 'ended', all: (x) => x.baihen > 0};
    const draw = () => { const r = sc.filter(sets[BF.t]).sort(BF.t === 'low' ? (a, b) => low.get(b)[1].gain - low.get(a)[1].gain : (a, b) => b.baihen - a.baihen), up = (x) => low.get(x);
      U.put(box, chips([['check', `売場で確認 ${sc.filter(sets.check).length}`], ['order', `発注で改善 ${sc.filter(sets.order).length}`, 'inc'], ['low', `売変IIIが少なく品切れ ${low.size}`], ['ended', `販売終了 ${sc.filter(sets.ended).length}`], ['all', 'すべて']], BF.t, (k) => { BF.t = k; draw(); }, '売変IIIの種類'),
        BF.t === 'check' ? h('p.note.w', '確認する順番の目安です。商品ごとの多い・少ないは週によって入れ替わりやすいため、この一覧だけを理由に発注を減らさないでください。') : BF.t === 'low' ? h('p.note.w', `売変III率${LOW.rate * 100}%未満で、発注した日の半分以上が品切れのまま閉店した商品です。毎日1個ずつ増やした場合の荒利益が大きい順に並べています。見込みは、ばらつきを割り引く前の${ctx.days}日間の推定です。`) : null,
        paged(r, 12, (q) => {
          const lw = BF.t === 'low', tag = (x) => lw && !isAct(x) ? '品切れが多い' : BAI[x.bai] || '売変IIIなし', act = (x) => h('td.l', x.group ? h('span.act.dec', `▼ ${dayOf(x.group)} −1個（まとめて）`) : badge(x));
          const cols = lw ? [['荒利益高', (x) => f.yen(x.g)], ['品切れのまま閉店', (x) => `${x.outDays}/${x.orderDays}日`], ['＋1個/日の売上', (x) => f.syen(up(x)[1].dSaleYen)], ['＋1個/日の荒利益', (x) => f.syen(up(x)[1].gain)]]
            : [['推定値引額', (x) => f.yen(x.disc)], ['値引率', (x) => f.pct(x.discRate)], ['他店の値引率', (x) => x.peerRate == null ? '—' : f.pct(x.peerRate)], ['廃棄高', (x) => f.yen(x.wy)], ['荒利益高', (x) => h(x.g < x.baihen ? 'span.bad' : 'span', f.yen(x.g))]];
          if (ST.view === 'table') return table([['商品', 'l'], ['店舗', 'l'], ['見立て', 'l'], ['売変III'], ['売変III率'], ...cols.map(([t]) => [t]), ['発注の提案', 'l']], q.map((x) => h('tr', h('td.w', nameBtn(x), h('div.meta', x.cat)), h('td.l', sh(x.st)), h('td.l', tag(x)), h('td.n', h('b', f.yen(x.baihen))), h('td.n', f.pct(x.baiRate)), cols.map(([, g]) => h('td.n', g(x))), act(x))), {label: '売変IIIの商品一覧'});
          return h('div.cards', q.map((x) => h('article.card', h('div.hd', h('div', nameBtn(x), h('div.meta', `${sh(x.st)}・${x.cat}`)), h('span.tag', tag(x))), kv([['売変III（率）', `${f.yen(x.baihen)}（${f.pct(x.baiRate)}）`], ['荒利益高', f.yen(x.g)], ...(lw ? [['品切れのまま閉店', `${x.outDays}/${x.orderDays}日`], ['1日平均の発注', f.n1(x.avgBuy) + '個']] : [['推定値引額', f.yen(x.disc)], ['廃棄高', f.yen(x.wy)]])]),
            lw ? h('p.why', `毎日1個増やすと、売上${f.syen(up(x)[1].dSaleYen)}、荒利益${f.syen(up(x)[1].gain)}（悲観${f.syen(up(x)[0].gain)}〜楽観${f.syen(up(x)[2].gain)}）。${isAct(x) ? `提案：${x.rec.text}` : 'ばらつきを割り引くと、増やす提案には届きません。'}`) : x.bai ? h('p.why', baiWhy(x)) : null)));
        })); };
    draw();
    return [h('section.hero', h('div', h('p.small', `${scopeLabel()}｜売変III＝値引＋廃棄（${ctx.days}日間・売価）`), h('h2', h('span.nb', `売変III ${f.yen(all)}`), ' ', h('span.nb', `（定価売上の${f.pct(div(all, full))}）`)), h('p', `内訳は、値引が${f.yen(t('disc'))}（推定）、廃棄が${f.yen(t('wy'))}です。`))),
      h('div.kpis', {id: 'baiKpis'}, mk('1日平均 売変III', f.yen(T.bd), (o) => o.bd, false, false), mk('売変III率', f.pct(T.br), (o) => o.br, false, true, '売変III÷（販売高＋値引）'), mk('1日平均 値引（推定）', f.yen(T.dcd), (o) => o.dcd, false, false), mk('1日平均 廃棄高', f.yen(T.wd), (o) => o.wd, false, false)),
      sec('もっとチャンスはあるか', `${scopeLabel()}・直近${ctx.days}日間の実績から計算`, h('div.panel.stack', h('p', h('b', act.length + gs.length ? `あります。商品と曜日を絞って発注を見直すと、荒利益は${f.syen(gain)}${per}の見込みです。` : '発注を変えて荒利益が増えると言える商品は、今のデータでは見つかりませんでした。')), act.length + gs.length ? h('p.small.muted', '控えめに割り引いた推定です。', later(rate, () => { const r = btRate(); rate.textContent = r == null ? '' : `過去2週間での検証で実現したのは、見込みの約${f.pct(Math.max(0, r), 0)}でした。`; })) : null, h('ul.list',
        gs.length ? h('li', h('b', 'カテゴリでまとめて減らす：'), `${gs.length}件、見込み${f.syen(gainG(gs))}。商品ごとでは根拠が足りなくても、値引と廃棄をカテゴリで合計すると見えてきたチャンスです。下のカードに対象商品があります。`) : null,
        act.length ? h('li', h('b', '商品ごとの提案：'), `${act.length}品、見込み${f.syen(gainOf(act))}（増やす${n('inc')}・減らす${n('dec')}・振り替え${n('dow')}）。値引の増減も計算に入れています。`) : null,
        low.size ? h('li', h('b', '売変IIIが少なく、よく品切れする商品：'), `${low.size}品を毎日1個ずつ増やすと、売上は${f.syen(lo(1, 'dSaleYen'))}ですが、廃棄と値引も増えるため、荒利益は差し引き${f.syen(lo(1, 'gain'))}（悲観${f.syen(lo(0, 'gain'))}〜楽観${f.syen(lo(2, 'gain'))}）です。${n('inc') ? 'まとめて増やさず、提案の出ている商品に絞ってください。' : 'まとめて増やすのは避けてください。'}`) : null,
        cut.length ? h('li', h('b', c('gain') < 0 ? '一律に減らすのは逆効果：' : '一律に減らした場合：'), `発注中の${cut.length}品を毎日1個ずつ減らすと、廃棄の原価と値引は${f.yen(c('gWaste') + c('gMark'))}減りますが、売り逃しで荒利益を${f.yen(-c('gSale'))}失い、差し引き${f.syen(c('gain'))}になります。`) : null,
        hi ? h('li', h('b', `${sh(hi.st)}は値引の出し方を確認：`), `同じ商品をほかの店と同じ出し方で売った場合より、値引が${f.yen(hi.diff)}多く出ています（${wk}週中${hiW}週で多い）。前日からの在庫を売る割合は${f.pct(hi.share, 0)}（全店${f.pct(hi.shareAll, 0)}）${hi.share <= hi.shareAll ? 'で、在庫が多いためではありません' : 'です'}。前日からの在庫を売った日のうち値引のあった日は${f.pct(hi.freq, 0)}（全店${f.pct(hi.freqAll, 0)}）、値引のあった日の値引率は${f.pct(hi.depth, 0)}（全店${f.pct(hi.depthAll, 0)}）です。見切りの時刻・値引額と、クーポンの利用を確認してください。`) : null,
        endB ? h('li', h('b', '販売終了・期間限定の商品：'), `売変IIIの${f.pct(div(endB, all), 0)}（${f.yen(endB)}）を占めます。売変III率は${f.pct(div(endB, endY))}で、発注が続いている商品は${f.pct(div(all - endB, full - endY))}です。`) : null), btn('発注の提案を見る', () => { AF.t = 'all'; go('actions'); }, 'link'))),
      gs.length ? sec('カテゴリでまとめて減らす', '対象品を1個ずつ減らす曜日。商品別の提案とは対象が重なりません', h('div.cards', gs.map(groupCard))) : null,
      sec('売変IIIの内訳', '廃棄は実績、値引とその内訳は推定です', h('div.panel.wrapl', U.rank([['廃棄', t('wy'), '#d9480f'], ['値引：在庫に連動', linked, '#b45309'], ['値引：全店セールの日', t('discSale'), '#64748b'], ['値引：その他', t('discEtc'), '#94a3b8']].map(([name, v, color]) => ({name, v, color})), (v) => `${f.yen(v)}（${f.pct(div(v, all), 0)}）`), h('p.small.muted', '「在庫に連動」は、前日からの在庫を売る日に増える値引です。発注や見切りの見直しで減る可能性がありますが、全額をなくせるという意味ではありません。「その他」はクーポンなどで、理由は分かりません。'))),
      sec('店舗別の売変III', '「他店との差」は、前日からの在庫を売るときの値引を、同じ商品のほかの店と比べた差額です。プラスは値引が多いことを示し、そのまま改善できる金額ではありません。「値引のあった日」は、前日からの在庫を売った日に占める割合です', table([['店舗', 'l'], ['売変III'], ['売変III率'], ['推定値引額'], ['値引率'], ['廃棄高'], ['廃棄高の比率'], ['前日在庫からの販売'], ['値引のあった日'], ['その日の値引率'], ['他店との差'], ['発注の提案']], rows.map((q) => h('tr', h('td.l', sh(q.s)), h('td.n', h('b', f.yen(q.b))), h('td.n', f.pct(div(q.b, q.f))), h('td.n', f.yen(q.d)), h('td.n', f.pct(div(q.d, q.f))), h('td.n', f.yen(q.w)), h('td.n', f.pct(div(q.w, q.f))), h('td.n', q.o ? f.pct(q.o.share, 0) : '—'), h('td.n', q.o ? f.pct(q.o.freq, 0) : '—'), h('td.n', q.o ? f.pct(q.o.depth, 0) : '—'), h('td.n', q.o ? f.syen(q.o.diff) : '—'), h('td.n', `${q.a.filter(isAct).length}品＋${gs.filter((g) => g.st === q.s).length}件`))), {label: '店舗別の売変III'})),
      sec('分類別の売変III', '押すとその分類に絞り込みます', h('div.panel.wrapl', U.rank(L.groupsOf(ST.lv, sc).map((k) => { const a = sc.filter((x) => x[ST.lv] === k), b = t('baihen', a); return {name: k, v: b, r: div(b, t('y', a) + t('disc', a)), color: '#b45309'}; }).filter((q) => q.v > 0).sort((a, b) => b.v - a.v).slice(0, 12), (v, q) => `${f.yen(v)}（${f.pct(q.r)}）`, null, (q) => { ST.cat = q.name; render(); }))),
      sec('商品別の売変III', '種類を選ぶと、確認する商品を絞り込めます', h('div.row', viewToggle()), box)];
  }

  // ================= シミュレーター =================
  function simulator(x, init, onSave) {
    const plan = init.slice(), box = h('div.panel.stack'), day = x.dow || E.dowStats(x);
    const setAll = (fn) => { for (let w = 0; w < 7; w++) plan[w] = fn(w); draw(); };
    const step = (w, d) => { const v = plan[w] === 'skip' ? -Math.round(day[w].buy || 0) : plan[w]; plan[w] = Math.max(-20, Math.min(20, v + d)); draw(); };
    function draw() {
      const S = ['low', 'std', 'high'].map((k) => E.simulate(x, plan, k)), any = plan.some((p) => p), s = S[1];
      const row = (t, now, get, m, z) => [h('div.l', {class: z}, t), h('div', {class: z}, now), S.map((q, i) => h('div', {class: [z, i === 1 ? 'm' : ''].join(' ')}, get(q)))];
      const w0 = E.wasteRate(x.sale, x.waste), rk = (q) => { const r = E.wasteRate(q.sale, q.waste) ?? 0; return r >= 0.12 || r - w0 >= 0.05 ? '高' : r >= 0.06 || r - w0 >= 0.02 ? '中' : '低'; };
      U.put(box, h('div.steps', DOW.map((d, w) => h('div.stp', h('span.d', d), h('b', {class: plan[w] === 'skip' || plan[w] < 0 ? 'dn' : plan[w] > 0 ? 'up' : ''}, plan[w] === 'skip' ? '休' : plan[w] > 0 ? '＋' + plan[w] : plan[w] < 0 ? '−' + -plan[w] : '0'), h('span.b', `平均${f.n1(day[w].buy)}`), btn('＋', () => step(w, 1), '', {'aria-label': d + '曜を1個増やす'}), btn('−', () => step(w, -1), '', {'aria-label': d + '曜を1個減らす'})))),
        h('div.row', isAct(x) ? btn('推奨どおり', () => setAll((w) => x.rec.plan[w]), 'btn') : null, btn('毎日 ＋1', () => setAll(() => 1), 'btn'), btn('毎日 −1', () => setAll(() => -1), 'btn'), btn('平日 ＋1', () => setAll((w) => w < 5 ? 1 : 0), 'btn'), btn('0に戻す', () => setAll(() => 0), 'btn')),
        h('div.scen', ['', '実績', '悲観', '標準', '楽観'].map((t, i) => h('div.h', {class: i ? '' : 'l'}, t)),
          row('予測販売数', f.n0(x.sale), (q) => f.n1(q.sale)), row('予測廃棄数', x.waste, (q) => f.n1(q.waste)), row('予測廃棄率', f.pct(w0), (q) => f.pct(E.wasteRate(q.sale, q.waste))),
          row('売上の増減', '—', (q) => f.syen(q.dSaleYen)), row('値引の増減', '—', (q) => f.syen(q.dMark)), row('荒利益の増減', '—', (q) => h('b', {class: q.gain > 0.5 ? 'good' : q.gain < -0.5 ? 'bad' : ''}, f.syen(q.gain))), row('廃棄リスク', w0 >= 0.12 ? '高' : w0 >= 0.06 ? '中' : '低', rk, null, 'z')),
        h('p.small.muted', any ? `${ctx.days}日間の推定値（発注は合計${f.sn1(s.dBuy)}個）。過去の実績をなぞり直した計算で、確定した結果ではありません。${s.blocked ? `${s.blocked}日分は、実績上の最小発注数（${x.lot}個）を下回るため変更していません。` : ''}${S[0].gain === S[2].gain ? '減らすだけの計画は実際の販売・廃棄から計算するため、3つのシナリオが同じ値になります。' : '悲観は「買えなかった客の半分が別の商品を買う・廃棄が1.5倍出やすい・発注を減らしても値引は見込みの半分しか減らない」、楽観は「需要が推定の上限・途中補充の日も売り逃しあり・増やしても値引は見込みの半分しか増えない」の想定です。'}` : '増減数を入れると、3つのシナリオで結果が出ます。発注していない曜日には反映されません。'),
        btn(BASKET.some((b) => b.key === x.key) ? '一覧を更新' : '複数商品の合計に追加', () => { BASKET = BASKET.filter((b) => b.key !== x.key); BASKET.push({key: x.key, plan: plan.map(String)}); U.store.set('aico-sim', BASKET); U.toast('シミュレーター画面の合計に入れました'); if (onSave) onSave(); }, 'btn', {disabled: !any}));
    }
    draw(); return box;
  }
  let BASKET = U.store.get('aico-sim', []).filter((b) => KEY.has(b.key));
  const toPlan = (p) => p.map((v) => v === 'skip' ? 'skip' : Math.max(-20, Math.min(20, parseInt(v, 10) || 0)));
  let SIMQ = '', SIMX = null;
  function simPage() {
    const list = h('div'), pane = h('div'), tot = h('div');
    const find = () => { const q = SIMQ.trim().normalize('NFKC').toLowerCase(), r = q ? L.scope().filter((x) => !x.ended && x.name.normalize('NFKC').toLowerCase().includes(q)).slice(0, 12) : L.scope().filter(isAct).sort(byPrio).slice(0, 8); U.put(list, h('p.small.muted', q ? '検索結果（上位12件）' : '提案のある商品'), h('div.chips', r.map((x) => btn(`${x.name}（${sh(x.st)}）`, () => { SIMX = x.key; show(); pane.scrollIntoView({behavior: 'smooth', block: 'center'}); }, 'chip'))), r.length ? null : h('p.note', '見つかりませんでした。')); };
    const show = () => { const x = KEY.get(SIMX); U.put(pane, ...(x ? [h('div.row', nameBtn(x), h('span.meta', sh(x.st)), badge(x)), simulator(x, (() => { const b = BASKET.find((q) => q.key === x.key); return b ? toPlan(b.plan) : isAct(x) ? x.rec.plan : E.emptyPlan(); })(), total)] : [])); };
    const total = () => { const r = BASKET.map((b) => { const x = KEY.get(b.key), p = toPlan(b.plan); return {x, p, S: ['low', 'std', 'high'].map((k) => E.simulate(x, p, k))}; }), t = (i, k) => sum(r.map((q) => q.S[i][k]));
      U.put(tot, r.length ? h('div.stack', table([['商品', 'l'], ['店舗', 'l'], ['変更内容', 'l'], ['売上増減（標準）'], ['廃棄数増減'], ['荒利益 悲観'], ['荒利益 標準'], ['荒利益 楽観'], ['', 'l']], [...r.map((q) => h('tr', h('td.w', nameBtn(q.x)), h('td.l', sh(q.x.st)), h('td.l', E.planText(q.p)), h('td.n', f.syen(q.S[1].dSaleYen)), h('td.n', f.sn1(q.S[1].dWaste)), q.S.map((s) => h('td.n', f.syen(s.gain))), h('td.l', btn('外す', () => { BASKET = BASKET.filter((b) => b.key !== q.x.key); U.store.set('aico-sim', BASKET); total(); }, 'link')))),
        h('tr', h('td.l', h('b', '合計')), h('td'), h('td'), h('td.n', h('b', f.syen(t(1, 'dSaleYen')))), h('td.n', h('b', f.sn1(t(1, 'dWaste')))), [0, 1, 2].map((i) => h('td.n', h('b', f.syen(t(i, 'gain'))))), h('td'))], {label: 'シミュレーションの合計'}), h('p.small.muted', `${ctx.days}日間の推定値。商品どうしの食い合い（増やした商品が別の商品の販売を減らす影響）は含みません。`)) : h('p.note', '上で商品を選び、増減数を入れて「合計に追加」を押すと、ここで合計を比べられます。')); };
    let t; const inp = h('input', {type: 'search', placeholder: '商品名で検索', 'aria-label': 'シミュレーションする商品を検索', value: SIMQ, oninput: () => { SIMQ = inp.value; clearTimeout(t); t = setTimeout(find, 160); }});
    find(); show(); total();
    return [sec('発注変更シミュレーター', `${scopeLabel()}。商品を選んで、曜日ごとの増減数を入れてください`, inp, list, pane), sec('複数商品の合計', null, tot)];
  }

  // ================= 効果検証（PDCA） =================
  const PF = {promo: false, st: ''};
  /** 記録の対象。まとめて減らす提案は、記録したときの対象商品を合計して1つの商品として扱う */
  function targetOf(k) {
    if (KEY.has(k)) return KEY.get(k);
    const o = LOG[k], its = o && o.items ? o.items.map((n) => KEY.get(o.store + '|' + n)).filter(Boolean) : [];
    return its.length ? Object.assign(E.merge(its), {key: k, name: o.name}) : null;
  }
  function pdca() {
    const T = new Map(Object.keys(LOG).map((k) => [k, targetOf(k)])), keys = [...T.keys()].filter((k) => T.get(k) && L.inScope(T.get(k)) && (PF.st === '' || LOG[k].status === +PF.st)), lost = [...T.values()].filter((x) => !x).length, done = new Set([...T].filter(([k, x]) => x && LOG[k].status >= 2).flatMap(([k, x]) => x.items ? x.items.map((q) => q.key) : [k]));
    const file = h('input', {type: 'file', accept: '.csv,text/csv', hidden: true, onchange: () => { const q = file.files[0]; if (q) q.text().then(importCsv); }});
    const one = (k) => {
      const x = T.get(k), o = LOG[k], B = o.start ? E.beforeAfter(x, o.start, ctx, {excludePromo: PF.promo, exclude: done}) : null;
      const line = (t, a, b, fm, good, peer) => {   // 表示の桁で0になる差は、良し悪しの色を付けない
        const d = b - a, sg = (v) => !U.ok(v) ? '—' : (fm(Math.abs(v)) === fm(0) ? '±' : v > 0 ? '＋' : '−') + fm(Math.abs(v)), z = !U.ok(d) || fm(Math.abs(d)) === fm(0);
        return h('tr', h('td.l', t), h('td.n', fm(a)), h('td.n', fm(b)), h('td.n', {class: z ? '' : (d > 0) === good ? 'good' : 'bad'}, sg(d)), h('td.n', peer == null ? '—' : sg(peer))); };
      const memo = h('input', {value: o.memo, placeholder: 'メモ（特売・天候・売場変更など）', 'aria-label': 'メモ', style: 'flex:1 1 200px', onchange: () => setLog(x, {memo: memo.value})}), dt = h('input', {type: 'date', value: o.start, 'aria-label': '実施日', onchange: () => { setLog(x, {start: dt.value}); render(); }});
      return h('article.card', h('div.hd', h('div', x.items ? h('b', x.name) : nameBtn(x), h('div.meta', `${sh(x.st)}・対応時の提案：${o.text}`)), statusSel(x, render)), h('div.row', h('label.small', '実施日 ', dt), memo),
        !o.start ? h('p.note', '実施日を入れると、前後の実績を比べられます。') : !B.ok ? h('p.note', `${B.why}データは${f.md(ctx.range[1])}までです。新しい実績を取り込むと、ここに前後の比較が出ます。`) : [
          table([['1日平均', 'l'], ['実施前'], ['実施後'], ['変化'], ['同分類の未対応品']], [line('販売数', B.before.sale, B.after.sale, f.n1, true, B.peer.sale), line('廃棄数', B.before.waste, B.after.waste, (v) => (+v).toFixed(2), false, B.peer.waste), line('廃棄率', B.before.wasteRate, B.after.wasteRate, f.pct, false), line('17時前品切れ率', B.before.early, B.after.early, (v) => f.pct(v, 0), false, B.peer.early), line('売変III', B.before.bai, B.after.bai, f.yen, false, B.peer.bai), line('荒利益高', B.before.gross, B.after.gross, f.yen, true, B.peer.gross)], {label: '改善前後の比較'}),
          h('p.note', {class: B.enough ? '' : 'w'}, `${B.enough ? '' : `実施後のデータが${B.afterDays}日分しかないため、まだ判断できません（目安は14日以上）。`}共通する曜日（${B.dows.map((w) => DOW[w]).join('・')}）だけで、曜日の重みをそろえて比べています。${!PF.promo && Math.abs(B.before.promo - B.after.promo) >= 0.2 ? '前後で値引き・特売の日の割合が大きく違います。' : ''}変化には季節・天候・販促の影響も含まれるため、発注変更だけの効果とは言い切れません。右端の列（同じ店舗・同じ分類で、対応していない商品の平均変化）と比べて判断してください。`)]);
    };
    return [sec('効果検証', '対応した商品の前後を比べて、続けるか見直すかを決めます', h('p.note.w', '対応状況・メモは、この端末のこのブラウザにだけ保存されます。ほかの人や端末とは自動で共有されません。共有するときはCSVで書き出し、相手の画面で読み込んでください。'),
      progress(L.scope()), h('div.row', btn('CSVを書き出す', exportCsv, 'btn.pri'), btn('CSVを読み込む', () => file.click(), 'btn'), file, h('label.small', (() => { const c = h('input', {type: 'checkbox', checked: PF.promo, onchange: () => { PF.promo = c.checked; render(); }}); return c; })(), ' 値引き・特売の日を除いて比べる'), select([['', '対応状況：すべて'], ...STATUS.map((t, i) => [String(i), t]).slice(1)], PF.st, (v) => { PF.st = v; render(); }, '対応状況')),
      lost ? h('p.small.muted', `今のデータにない商品の記録が${lost}件あります（CSVには含まれます）。`) : null,
      keys.length ? h('div.cards.two', keys.sort((a, b) => LOG[b].updated.localeCompare(LOG[a].updated)).map(one)) : h('p.note', 'まだ記録がありません。アクションのカードで対応状況を変えると、ここに並びます。'), keys.length ? null : btn('アクションを見る', () => go('actions'), 'btn more'))];
  }
  const COLS = ['店舗', '商品名', '対応状況', '実施日', '提案内容', '推定荒利益改善額', '曜日別計画（月〜日）', 'メモ', '更新日時', '対象商品'];
  function exportCsv() {
    const safe = (v) => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    // 提案があって未対応のものも書き出し、店舗での確認表として使えるようにする
    const rows = new Map(Object.entries(LOG)); [...L.scope().filter(isAct), ...groupsIn()].forEach((x) => { if (!rows.has(x.key)) rows.set(x.key, {store: x.st, name: x.name, status: 0, start: '', memo: '', updated: '', ...planOf(x)}); });
    const csv = [COLS, ...[...rows.values()].map((o) => [o.store, o.name, STATUS[o.status], o.start, o.text, o.gain, o.plan.join('|'), o.memo, o.updated, (o.items || []).join('|')])].map((r) => r.map(safe).join(',')).join('\r\n');
    const a = h('a', {href: URL.createObjectURL(new Blob(['\ufeff' + csv], {type: 'text/csv'})), download: `AICO_対応状況_${today()}.csv`}); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function parseCsv(t) { const R = []; let r = [], c = '', q = false; t = t.replace(/^\ufeff/, ''); for (let i = 0; i < t.length; i++) { const k = t[i]; if (q) { if (k === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += k; } else if (k === '"') q = true; else if (k === ',') { r.push(c); c = ''; } else if (k === '\n') { r.push(c.replace(/\r$/, '')); R.push(r); r = []; c = ''; } else c += k; } if (c || r.length) { r.push(c.replace(/\r$/, '')); R.push(r); } return R; }
  function importCsv(text) {
    const [head, ...rows] = parseCsv(text), ix = COLS.map((c) => (head || []).indexOf(c));
    if (ix.slice(0, 3).some((i) => i < 0)) { U.toast('このCSVは読み込めません（列名が違います）'); return; }
    let n = 0; for (const r of rows) {
      const v = ix.map((i) => (r[i] || '').replace(/^'(?=[=+\-@])/, '')), s = STATUS.indexOf(v[2]), k = v[0] + '|' + v[1]; if (s < 0 || !v[1] || (s === 0 && !v[7])) continue;
      if (LOG[k] && LOG[k].updated >= v[8]) continue;   // 新しいほうを残す
      LOG[k] = {store: v[0], name: v[1], status: s, start: /^\d{4}-\d\d-\d\d$/.test(v[3]) ? v[3] : '', text: v[4], gain: +v[5] || 0, plan: v[6].split('|'), memo: v[7], updated: v[8] || new Date().toISOString()}; if (v[9]) LOG[k].items = v[9].split('|'); n++;
    }
    U.store.set('aico-actions', LOG); U.toast(`${n}件を読み込みました`); render();
  }

  // ================= 店舗比較（SC） =================
  function storeRows() {
    const [ci, pj] = L.cmp();
    return STORES.map((s) => { const its = ITEMS.filter((x) => x.st === s && L.inCat(x)), T = L.aggP(its, ST.per), C = L.aggP(its, ci), P = pj == null ? null : L.aggP(its, pj), act = its.filter(isAct), gs = ctx.groups.filter((g) => g.st === s && g.items.every(L.inCat)), K = L.cust(ST.per, null, s); return {s, its, T, act, gs, gain: gainOf(act) + gainG(gs), chk: its.filter((x) => x.rec.type === 'check').length, dw: P ? div(C.wd - P.wd, P.wd) : null, K, imp: T.cd + T.lgd[1]}; }).sort((a, b) => b.gain - a.gain);
  }
  const pickStore = (s) => { ST.store = s; savePref(); render(); scrollTo(0, 0); };
  function storeTable() {
    const r = storeRows();
    return h('div', {id: 'storeTable'}, ST.view === 'table' || innerWidth >= 1024 ? table([['順位', 'l'], ['店舗', 'l'], ['改善見込額'], ['提案'], ['まとめて減らす'], ['要確認'], ['1日販売高'], ['1日荒利益高'], ['荒利益率'], ['1日廃棄高'], ['前週比'], ['廃棄率'], ['1日売変III'], ['売変III率'], ['機会損失推定（1日・売上）'], ['同（荒利）']], r.map((q, i) => h('tr', h('td.l', i + 1), h('td.l', btn(sh(q.s), () => pickStore(q.s), 'nm')), h('td.n', h('b', f.syen(q.gain))), h('td.n', q.act.length + '品'), h('td.n', q.gs.length + '件'), h('td.n', q.chk + '品'), h('td.n', f.yen(q.T.yd)), h('td.n', f.yen(q.T.gd)), h('td.n', f.pct(q.T.gr)), h('td.n', f.yen(q.T.wd)), h('td.n', {class: !U.ok(q.dw) || Math.abs(q.dw) < 0.01 ? '' : q.dw > 0 ? 'bad' : 'good'}, f.spct(q.dw)), h('td.n', f.pct(q.T.wr)), h('td.n', f.yen(q.T.bd)), h('td.n', f.pct(q.T.br)), h('td.n', f.yen(q.T.lyd[1])), h('td.n', f.yen(q.T.lgd[1])))), {label: '店舗比較'})
      : h('div.cards', r.map((q, i) => h('article.card', h('div.hd', btn(`${i + 1}. ${sh(q.s)}`, () => pickStore(q.s), 'nm'), h('b', f.syen(q.gain))), kv([['1日販売高', f.yen(q.T.yd)], ['1日荒利益高', f.yen(q.T.gd)], ['荒利益率', f.pct(q.T.gr)], ['1日廃棄高', f.yen(q.T.wd)], ['廃棄高 前週比', f.spct(q.dw), !U.ok(q.dw) || Math.abs(q.dw) < 0.01 ? '' : q.dw > 0 ? 'bad' : 'good'], ['廃棄率', f.pct(q.T.wr)], ['1日売変III（率）', `${f.yen(q.T.bd)}（${f.pct(q.T.br)}）`], ['機会損失推定（荒利/日）', f.yen(q.T.lgd[1])], ['提案', `商品別${q.act.length}品・まとめて${q.gs.length}件`], ['要確認', q.chk + '品']])))));
  }
  function stores() {
    const r = storeRows(), col = (s) => L.COLOR[s], rk = (get) => r.map((q) => ({name: sh(q.s), v: get(q), s: q.s, color: col(q.s)})).sort((a, b) => b.v - a.v), on = (q) => pickStore(q.s);
    const inc = L.chain((x) => x.rec.type === 'inc', (x) => x.rec.gain), out = L.chain((x) => x.outDays >= 5 && !x.ended, (x) => x.lostGross[1]), wst = L.chain((x) => x.waste >= 3 && !x.ended, (x) => x.wasteCost);
    const li = (a, u) => a.length ? table([['商品・店舗', 'l'], [u]], a.slice(0, 10).map((q) => h('tr', h('td.w', nameBtn(q.g[0]), h('div.meta', q.g.map((x) => sh(x.st)).join('・'))), h('td.n', f.yen(q.v)))), {label: u}) : h('p.note', '該当なし');
    return [sec('店舗比較', `荒利益改善見込額の大きい順${ST.cat ? '・' + L.catLabel() : ''}（${L.perLabel(ST.per)}）`, storeTable()),
      h('div.g3', h('div.panel', h('h3', '廃棄高（1日平均）'), U.rank(rk((q) => q.T.wd), f.yen, null, on)), h('div.panel', h('h3', '客1,000人あたり廃棄高'), U.rank(rk((q) => div(q.T.wy, q.K.n / 1000)), f.yen, null, on), h('p.small.muted', '客数の違いをならした比較')), h('div.panel', h('h3', '機会損失推定額（1日・荒利益）'), U.rank(rk((q) => q.T.lgd[1]), f.yen, null, on))),
      sec('優先的に指導する店舗と商品', '各店舗の優先度上位3品', h('div.g2', r.map((q) => h('div.panel', h('h3', `${sh(q.s)}　${f.syen(q.gain)}/${ctx.days}日`), q.act.length + q.gs.length ? h('ol.list', q.gs.map((g) => h('li', `${g.cat}（${g.items.length}品） `, h('span.act.dec', `▼ ${dayOf(g)} 1個ずつ減らす`))), q.act.sort(byPrio).slice(0, 3).map((x) => h('li', nameBtn(x), ' ', badge(x)))) : h('p.muted', '数値で提案できる商品はありません'), btn('この店舗を開く', () => { ST.store = q.s; go('home'); }, 'link'))))),
      sec('複数店舗で共通する商品', '2店舗以上で同じ問題が出ている商品。店舗の偶然ではなく、商品側の要因の可能性があります', h('div.g3', h('div.stack', h('h3', '発注増を提案'), li(inc, '改善見込')), h('div.stack', h('h3', '品切れのまま閉店が多い'), li(out, '売り逃し推定（荒利）')), h('div.stack', h('h3', '廃棄が出ている'), li(wst, '廃棄の原価')))),
      sec('店舗別の推移', null, L.trend())];
  }

  // ================= 分析・データと定義 =================
  const analysis = () => [sec('分類別の実績', scopeLabel(), L.category()), sec('店舗別の推移', null, L.trend()), sec('条件抽出リスト', '従来の判定（早い品切れ・廃棄率のしきい値）による抽出', btn(L.isDefault() ? '⚙ 判定基準' : '⚙ 判定基準（変更中）', L.settings, 'btn more', {style: 'align-self:flex-start'}), L.legacy())];
  function data() {
    const q = D.quality, act = ITEMS.filter((x) => !x.ended), b = backtest(), g = (k) => sum(b.map((x) => x[k])), c = (fn) => ITEMS.filter(fn).length, by = (t) => b.filter((x) => x.type === t);
    const only = new Map(); act.forEach((x) => only.set(x.name, (only.get(x.name) || 0) + 1));
    return [sec('データの範囲', null, h('div.panel', kv([['対象期間', `${ctx.dates[0]}〜${ctx.dates[N - 1]}（${N}日）`], ['推奨の計算期間', `${ctx.range[0]}〜${ctx.range[1]}（${ctx.days}日）`], ['データの最終日', META.last_day || ctx.dates[N - 1]], ['集計した日', META.generated || '—'], ['利用データ件数', `${f.n0(q['実績のある行数'])}行（読込 ${f.n0(q['読込行数'])}行）`], ['店舗×商品', f.n0(ITEMS.length) + '件']]))),
      sec('推奨の答え合わせ', '途中までのデータで推奨を作り、その後1週間の実績でなぞり直して、見込みどおりになるかを確かめた結果（2週分）', h('div.panel.stack', table([['', 'l'], ['提案数'], ['見込み（1週）'], ['実現：悲観'], ['実現：標準'], ['実現：楽観'], ['プラスになった割合']], [['発注増', by('inc')], ['発注減', by('dec')], ['振り替え', by('dow')], ['まとめて減らす', by('group')], ['合計', b]].filter(([, l]) => l.length).map(([t, l]) => h('tr', h('td.l', t), h('td.n', l.length), h('td.n', f.syen(sum(l.map((x) => x.expect)))), ['low', 'std', 'high'].map((k) => h('td.n', f.syen(sum(l.map((x) => x[k]))))), h('td.n', f.pct(l.filter((x) => x.std > 0).length / l.length, 0)))), {label: '検証結果'}),
        h('p.note.w', `標準で見ると、実現額は見込みの${f.pct(Math.max(0, div(g('std'), g('expect')) || 0), 0)}でした。2週間だけの検証で、設定の調整にも同じ期間を使っているため、将来の成績を保証するものではありません。発注増の結果は需要の推定に依存します。`))),
      sec('データの点検結果', null, h('div.panel', kv([...Object.entries(q).slice(2).map(([k, v]) => [k, f.n0(v) + '件']), ['発注7日未満（判定を見送り）', c((x) => !x.ended && x.orderDays < 7) + '品'], ['直近7日の発注なし（販売終了・期間限定の可能性）', c((x) => x.ended) + '品'], ['新商品（初回発注から14日以内）', c((x) => x.isNew && !x.ended) + '品'], ['値引き・特売が多い商品', c((x) => x.promoShare >= ctx.P.promoShare) + '品'], ['1店舗だけで扱う商品', [...only.values()].filter((v) => v === 1).length + '品'], ['原価を単品で確認できない商品', c((x) => !x.costKnown) + '品']]))),
      sec('用語と計算方法', null, h('div.panel', h('ul.list', [
        '荒利益高＝販売高−（販売数＋廃棄数）×原価。廃棄のある行でこの式を検算し、誤差が平均1円未満であることを確認しています。廃棄の原価はすでに引かれているため、荒利益から廃棄をもう一度引くことはしません。',
        '廃棄を1個減らしたときの利益改善は「原価」です。売価ベースの廃棄高は利益改善額として使っていません。',
        '廃棄率＝廃棄数の合計÷（販売数の合計＋廃棄数の合計）、荒利益率＝荒利益高の合計÷販売高の合計。商品ごとの率を単純平均していません。分母が0のときは「—」と表示します。',
        '在庫数は閉店時の在庫です（前日在庫＋仕入−販売−廃棄と9割以上で一致）。品切れ時刻があり在庫が残っている日は「品切れ後に補充された日」、在庫が空欄の日は「品切れのまま閉店した日」として区別します。',
        '機会損失推定額：品切れのまま閉店した日について、推定需要×品切れから24時までの時間の割合。時間帯別の販売データがないため、1日を通して同じ速さで売れると仮定しています。昼に集中して売れる商品では実際とずれます。下限は代わりの商品を買う客を半分とみなした値、上限は途中補充の日も含めた値です。',
        '機会損失は、売上換算（売価）と荒利益換算（売価−原価）を分けて表示しています。',
        '推奨：毎日・平日・土日・曜日別・曜日の振り替えの候補ごとに、過去の在庫の動きを1日ずつなぞり直して荒利益の変化を計算します。日ごとのばらつきを差し引いても100円以上のプラスになるものだけを提案します。減らす提案は、直近2週の両方で、廃棄か在庫由来とみられる値引が出ている場合に限ります。',
        'まとめて減らす提案：発注提案のない商品を店舗×カテゴリで合計し、曜日ごとに「1商品1個ずつ減らす」計画を過去の実績でなぞり直します。日ごとのばらつき（標準誤差の2倍）を差し引いてもプラスで、対象が5品以上のものだけを出します。4週とも（対象期間の全週で）プラスなら信頼度「中」、それ以外は「低」です。',
        '信頼度：対象日数14日以上、問題が起きた日6日以上、起きた割合6割以上、悲観でも損しない、の4項目で判定。特売が多い・新商品・原価不明は下げ、対象が14日未満なら最高でも「中」。減らす提案は、検証で効果が安定しなかったため一律「低」です。',
        '優先度：割引後の改善見込額×信頼度の順位。店舗内の合計の上位5割までを「高」、8割までを「中」とします。',
        '天候：雨の日は商品詳細のグラフに表示し、推定需要には曜日別の客数を反映しています。天気コードは対応表がないため使っていません。',
        '推定値引額＝定価（仕入売価÷仕入数）×販売数−販売高。元データに値引の列がないための推定です。仕入売価から販売高・廃棄高・在庫の増減を引く別の方法でも、ほぼ同じ金額になることを確認しています。',
        '売変III＝推定値引額＋廃棄高（どちらも売価）。売変III率＝売変III÷（販売高＋推定値引額）。荒利益高には値引も廃棄の原価もすでに引かれているため、荒利益から売変IIIをもう一度引くことはしません。',
        `発注提案での値引の扱い：同じ商品で、前日からの在庫を多く売った日ほど値引が増える関係を調べ、値引のうち${f.pct(ctx.mark.link, 0)}を在庫連動とみています（全店セールの日を除く、繰り越し販売分に対する割合）。増やす提案では値引の増加、減らす提案では値引の減少を荒利益に入れます。関連を見た推定で、因果を証明するものではありません。`,
        '特売・値引き：売れた単価が標準売価より5%以上低い日。キャンペーンの予定表はデータにないため、名前や時期は分かりません。',
        '期間比較はすべて1日平均。店舗別データにない店舗（朝日町）は、ゼロではなく「データなし」として表示していません。'].map((t) => h('li', t))))),
      sec('分かっている制約', null, h('div.panel', h('ul.list', ['値引の理由（クーポン・セール・見切り）はデータにありません。全店で同じ日に値引された分だけを「全店セール」とし、残りは在庫との関連から推定しています。', '時間帯別の販売数、納品の便と時刻、発注単位、陳列量、特売の予定はデータにありません。', '各曜日は4回分だけです。曜日別の提案の信頼度は最高でも「中」にしています。', '対応状況は端末ごとの保存です。複数人で共有するには、認証付きのサーバーが必要です。', 'パスワード画面は簡易的な保護です。公開リポジトリに置いたファイルは誰でも入手でき、短いパスワードは解読されるおそれがあります。', '「SC」「店長」は表示の切り替えで、閲覧権限ではありません。どちらのモードでも全店舗のデータを見られます。'].map((t) => h('li', t))))),
      h('p.small.muted', `データ：${META.input}　Made by Biswash`)];
  }

  // ================= 画面の切り替え =================
  const PAGES = {home: ['ホーム', home, 'M3 11l9-8 9 8M5 10v10h14V10'], actions: ['アクション', actions, 'M4 6l2 2 3-4M4 13l2 2 3-4M4 20l2 2 3-4M13 6h8M13 13h8M13 20h8'], week: ['曜日計画', week, 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4'], items: ['商品', items, 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5'], stores: ['店舗比較', stores, 'M4 20V10M10 20V4M16 20v-7M21 20H3'], bai: ['売変III', baiPage], sim: ['シミュレーター', simPage], pdca: ['効果検証', pdca], analysis: ['分析', analysis], data: ['データと定義', data], item: ['商品詳細', item]};
  const ORDER = {sc: ['home', 'stores', 'actions', 'bai', 'week', 'items', 'sim', 'pdca', 'analysis', 'data'], store: ['home', 'actions', 'week', 'bai', 'items', 'sim', 'pdca', 'stores', 'analysis', 'data']};
  const icon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); return s; };
  const pos = {};
  function go(page, keep) { pos[location.hash] = scrollY; const u = '#' + page + (page === 'item' ? '/' + encodeURIComponent(ST.item) : ''); if (location.hash === u) { ST.page = page; render(); } else { ST.page = page; history.pushState(null, '', u); render(); } if (!keep) scrollTo(0, 0); }
  function route() { let p = 'home', k = ''; try { const m = location.hash.slice(1).split('/'); p = m[0]; k = decodeURIComponent(m.slice(1).join('/')); } catch (e) { /* 壊れたURLはホームへ */ } if (p === 'item' && KEY.has(k)) { ST.page = 'item'; ST.item = k; } else ST.page = PAGES[p] && p !== 'item' ? p : 'home'; }
  addEventListener('popstate', () => { route(); PRESET = null; render(); scrollTo(0, pos[location.hash] || 0); });
  function nav() {
    const o = ORDER[ST.mode], cur = ST.page === 'item' ? 'items' : ST.page, nA = L.scope().filter(isAct).length + groupsIn().length;
    U.put($('tabs'), ...o.map((k) => h('button', {type: 'button', 'data-p': k, 'aria-current': cur === k ? 'page' : null, onclick: () => go(k)}, PAGES[k][0], k === 'actions' ? h('i', nA) : null)));
    const main = ST.mode === 'sc' ? ['home', 'stores', 'actions', 'items'] : ['home', 'actions', 'week', 'items'];
    U.put($('bnav'), ...main.map((k) => h('button', {type: 'button', 'data-p': k, 'aria-current': cur === k ? 'page' : null, onclick: () => go(k)}, icon(PAGES[k][2]), PAGES[k][0])),
      h('button', {type: 'button', 'data-p': 'menu', 'aria-current': main.includes(cur) ? null : 'page', onclick: () => { const d = $('dlg'); U.put(d, h('div.dl', h('h2', 'メニュー'), h('div.menu', o.filter((k) => !main.includes(k)).map((k) => btn(PAGES[k][0], () => { d.close(); go(k); }, '', {'data-p': k}))), btn('閉じる', () => d.close(), 'btn'))); d.showModal(); }}, icon('M4 6h16M4 12h16M4 18h16'), 'メニュー'));
  }
  function top() {
    U.put($('mode'), ...[['sc', 'SC'], ['store', '店長']].map(([k, t]) => btn(t, () => { ST.mode = k; if (k === 'sc') ST.store = ''; savePref(); go('home'); }, '', {'aria-pressed': String(ST.mode === k), title: '表示の切り替えです（閲覧権限ではありません）'})));
    const s = select([...(ST.mode === 'sc' ? [['', '全店舗']] : ST.store ? [] : [['', '店舗を選ぶ']]), ...STORES.map((x) => [x, sh(x)])], ST.store, (v) => { ST.store = v; savePref(); render(); }, '店舗'); s.id = 'fStore';
    const p = select([['all', L.total.replace(/日間.*/, '日間')], ...L.PERIODS.map((q, i) => [String(i), q['期間']])], String(ST.per), (v) => { ST.per = v === 'all' ? 'all' : +v; render(); }, '期間（KPI・集計）'); p.id = 'fPer';
    const c = select([['', 'すべて'], ...L.groupsOf(ST.lv, ITEMS).map((v) => [v, v])], ST.cat, (v) => { ST.cat = v; render(); }, '分類'); c.id = 'fCat';
    U.put($('flt'), h('label', '店舗', s), h('label', '期間', p), h('label', L.LVN[ST.lv], c));
    U.put($('lvTop'), ...L.LV.map(([k, t]) => h('button', {type: 'button', role: 'tab', 'aria-selected': String(ST.lv === k), onclick: () => { ST.lv = k; ST.glv = k; ST.cat = ''; render(); }}, t)));
  }
  function render() { top(); nav(); U.put($('main'), ...PAGES[ST.page][1]().flat().filter(Boolean)); document.title = `${ST.page === 'item' ? KEY.get(ST.item).name : PAGES[ST.page][0]}｜AICO単品 発注改善`; }
  route(); render();
  window.AICO_APP = {ITEMS, ctx, groupsIn, backtest, ST, L, render, go, openItem, report, isAct, KEY, parts, importCsv, exportCsv, get LOG() { return LOG; }};   // テスト用
};
