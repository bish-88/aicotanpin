// 計算エンジンの単体テスト（架空の小さなデータだけを使うので、実データもパスワードも不要）
// 使い方: node --test tests/engine.test.js
const test = require('node:test'), assert = require('node:assert/strict'), path = require('path');
const E = require(path.join(__dirname, '..', 'report', 'engine.js'));
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≒ ${b}`);
const DATES = Array.from({length: 28}, (_, i) => new Date(Date.UTC(2026, 10, 16 + i)).toISOString().slice(0, 10));   // 11/16 は月曜
const DAYS = {cols: ['店舗名', '日付', '期間', '曜日', '客数'], rows: DATES.map((d, i) => ['A店', d, '', '月火水木金土日'[i % 7], 1000])};
/** f(i) → {b,s,w,t,stock}。売価300・原価200 の商品 */
function make(f, o = {}) {
  const price = o.price || 300, cost = o.cost || 200;
  const rows = DATES.map((_, i) => { const d = f(i); if (!d) return null; const {b = 0, s = 0, w = 0, t = -1, stock = null} = d, p = d.p || price; return [i, b, s, w, t, stock, s * p, w * price, s * p - (s + w) * cost]; }).filter(Boolean);
  const daily = {dates: DATES, rows: [[0, 'DIV', 'DEPT', o.cls || 'C', 'S', 'cat', o.name || '商品', price, rows]].concat(o.more || [])};
  return E.recommendAll(E.prepare(daily, DAYS, ['A店']));
}
const plan = (o) => { const p = E.emptyPlan(); for (const k in o) p[k] = o[k]; return p; };

test('曜日は月曜はじまりで正しく求まる', () => { assert.equal(E.dowOf('2026-11-16'), 0); assert.equal(E.dowOf('2026-12-13'), 6); });
test('原価・荒利益：廃棄1個は原価ぶん荒利益を減らす', () => {
  const x = make((i) => ({b: 3, s: 2, w: i % 2, stock: 1})).items[0];
  near(x.cost, 200); near(x.margin, 100); near(x.wasteCost, x.waste * 200); near(x.g, x.y - (x.sale + x.waste) * 200);
});
test('分母が0・データなしは null（0と区別）', () => { assert.equal(E.div(1, 0), null); assert.equal(E.wasteRate(0, 0), null); assert.equal(E.wasteRate(5, 0), 0); });
test('計画が0なら実績とまったく同じ', () => {
  const x = make((i) => ({b: 3, s: 2, w: i % 5 === 0 ? 1 : 0, stock: 1})).items[0], s = E.simulate(x, E.emptyPlan());
  assert.deepEqual([s.dBuy, s.dSale, s.dWaste, s.gain], [0, 0, 0, 0]); assert.equal(s.sale, x.sale); assert.equal(s.waste, x.waste);
});
test('減らす：廃棄が減った分は原価、売り逃した分は荒利で計算し、合計が一致', () => {
  const x = make(() => ({b: 4, s: 3, w: 1, stock: 0})).items[0], s = E.simulate(x, Array(7).fill(-1));
  near(s.dWaste, -28); near(s.dSale, 0); near(s.gain, 28 * 200); near(s.gSale + s.gWaste, s.gain);
  const y = make(() => ({b: 3, s: 3, t: 1380})).items[0], q = E.simulate(y, Array(7).fill(-1));
  near(q.dSale, -28); near(q.gain, -28 * 100);
});
test('増やす：3シナリオは 悲観 ≤ 標準 ≤ 楽観、増えた販売は追加数を超えない', () => {
  const x = make(() => ({b: 2, s: 2, t: 600})).items[0], g = ['low', 'std', 'high'].map((k) => E.simulate(x, Array(7).fill(1), k));
  assert.ok(g[0].gain <= g[1].gain && g[1].gain <= g[2].gain); g.forEach((s) => assert.ok(s.dSale >= 0 && s.dSale <= s.dBuy && s.dSale + s.dWaste <= s.dBuy + 1e-9));
});
test('毎日昼に売り切れ・廃棄なしなら発注増', () => { const R = make(() => ({b: 2, s: 2, t: 600})).items[0].rec; assert.equal(R.type, 'inc'); assert.ok(R.gain > 0); assert.ok(R.gain <= R.raw); });
test('毎日廃棄が出ていれば発注減', () => { const R = make(() => ({b: 5, s: 3, w: 2, stock: 0})).items[0].rec; assert.equal(R.type, 'dec'); assert.ok(R.gain > 0); });
test('品切れ後に補充された日は、標準では機会損失に数えない', () => {
  const x = make(() => ({b: 4, s: 3, t: 600, stock: 1})).items[0]; assert.equal(x.restockDays, 28); assert.equal(x.outDays, 0); assert.equal(x.lostQty[0], 0); assert.equal(x.lostQty[1], 0); assert.ok(x.lostQty[2] > 0);
});
test('遅い時刻の品切れほど機会損失は小さい', () => { const a = make(() => ({b: 2, s: 2, t: 600})).items[0], b = make(() => ({b: 2, s: 2, t: 1380})).items[0]; assert.ok(a.lostQty[1] > b.lostQty[1] * 3); });
test('発注日数が足りない商品には数値を提案しない', () => { const R = make((i) => i >= 22 ? {b: 2, s: 2, t: 600} : null).items[0].rec; assert.equal(R.type, 'check'); assert.equal(R.gain, 0); });
test('直近7日に発注がない商品は「直近の発注なし」', () => assert.equal(make((i) => i < 18 ? {b: 4, s: 2, w: 2, stock: 0} : null).items[0].rec.type, 'ended'));
test('前半だけ廃棄が出て直近2週は出ていなければ、減らす提案をしない', () => assert.notEqual(make((i) => i < 12 ? {b: 4, s: 3, w: 1, stock: 0} : {b: 4, s: 4, stock: 0}).items[0].rec.type, 'dec'));
test('曜日で過不足が逆なら振り替え、総発注数はほぼ同じ', () => {
  const R = make((i) => { const w = i % 7; return w === 0 ? {b: 6, s: 4, w: 2, stock: 0} : w === 4 ? {b: 6, s: 6, t: 480} : {b: 6, s: 6, stock: 0}; }).items[0].rec;
  assert.equal(R.type, 'dow'); assert.ok(R.plan[0] < 0 && R.plan[4] > 0, JSON.stringify(R.plan)); assert.ok(R.conf <= 2, '対象日数が少ないので信頼度は中まで');
});
test('実績のある最小発注数を下回る減らし方はしない', () => { const x = make((i) => ({b: 2, s: 1, w: 1, stock: 0})).items[0], s = E.simulate(x, Array(7).fill(-1)); assert.equal(s.dBuy, 0); assert.equal(s.blocked, 28); });
test('値引きで売れた商品は売価が下がり、注意が付く', () => { const x = make(() => ({b: 2, s: 2, t: 600, p: 240})).items[0]; near(x.price, 240); near(x.margin, 40); assert.equal(x.promoShare, 1); });
test('在庫：空欄の品切れ日は0、動きがない日は前日を引き継ぐ', () => { const x = make((i) => i === 0 ? {b: 5, s: 1, stock: 4} : i === 3 ? {s: 4, t: 900} : null).items[0]; assert.equal(x.D[1].close, 4); assert.equal(x.D[3].close, 0); assert.equal(x.D[3].out, true); });
test('前後比較：曜日をそろえ、実施後データがなければ比較しない', () => {
  const c = make((i) => ({b: 4, s: i < 14 ? 2 : 3, w: i < 14 ? 2 : 1, stock: 0})), r = E.beforeAfter(c.items[0], DATES[14], c);
  assert.ok(r.ok && r.enough); near(r.before.sale, 2); near(r.after.sale, 3); near(r.after.wasteRate, 0.25); assert.equal(E.beforeAfter(c.items[0], '2027-01-01', c).ok, false);
});
test('推奨の文言', () => { assert.equal(E.planText(plan({4: 1, 5: 1})), '金・土曜 ＋1個'); assert.equal(E.planText(Array(7).fill(1)), '毎日 ＋1個'); assert.equal(E.planText(E.emptyPlan()), '現状維持'); });

/** 値引つきの複数商品。old の日は前日の在庫を売り、そのとき disc 円の値引が出る */
function many(disc) {
  const rows = (k, st) => [st, 'DIV', 'DEPT', 'C', 'S', 'cat', '商品' + k, 300, DATES.map((_, i) => {
    const odd = (i + k) % 2, s = odd ? 2 : 1 + (k % 3 === 0 ? 1 : 0), dc = disc(odd, i, k, st);   // 偶数日に4個入れて2日で売る
    return [i, odd ? 0 : 2 + s, s, 0, -1, odd ? 0 : 2, s * 300 - dc, 0, s * 300 - dc - s * 200, dc];
  })];
  const names = ['A店', 'B店', 'C店'], L = []; for (let k = 0; k < 6; k++) for (let st = 0; st < 3; st++) L.push(rows(k, st));
  return E.recommendAll(E.prepare({dates: DATES, cols: ['日', '仕入数', '販売数', '廃棄数', '品切分', '在庫数', '販売高', '廃棄高', '荒利益高', '値引額'], rows: L}, DAYS, names));
}
test('売変III＝値引＋廃棄。値引の内訳を足すと値引額になる', () => {
  many((odd, i, k) => (odd && k % 2 ? 60 : 0)).items.forEach((x) => { near(x.baihen, x.disc + x.wy); near(x.discSale + x.discStock + x.discEtc, x.disc); });
});
test('在庫を売る日だけ値引が出るなら在庫連動、毎日同じなら連動なし', () => {
  const c = many((odd, i, k, st) => (odd && st === 0 ? 60 : 0)); assert.ok(c.mark.link > 0.8, 'link ' + c.mark.link);
  const none = many(() => 0); assert.equal(none.mark.link, 0); assert.ok(none.items.every((x) => x.mark === 0));
});
test('全店で同じ日に出た値引はセールとして分け、発注で減る値引には数えない', () => {
  const c = many((odd, i) => (i === 5 ? 60 : 0)); c.items.forEach((x) => { near(x.discSale, x.disc); near(x.discStock, 0); near(x.mark, 0); });
});
test('値引の増減：減らせば値引が減り、増やせば増える。荒利益の内訳に1回だけ入る', () => {
  const x = make(() => ({b: 4, s: 3, w: 0, stock: 4})).items[0]; x.mark = 20;
  const dn = E.simulate(x, Array(7).fill(-1)), up = E.simulate(x, Array(7).fill(1)), lo = E.simulate(x, Array(7).fill(-1), 'low');
  assert.ok(dn.dMark < 0 && up.dMark >= 0 && lo.dMark > dn.dMark); [dn, up].forEach((s) => near(s.gSale + s.gWaste + s.gMark, s.gain)); near(E.simulate(x, E.emptyPlan()).dMark, 0);
});

/** 同じカテゴリの n 商品。f(k, i, st) → {b,s,w,t,stock,dc}。売価300・原価200 */
function shop(n, f, stores = ['A店']) {
  const rows = []; stores.forEach((_, st) => { for (let k = 0; k < n; k++) rows.push([st, 'DIV', 'DEPT', 'C', 'S', 'おにぎり', '商品' + k, 300, DATES.map((_, i) => { const {b = 0, s = 0, w = 0, t = -1, stock = null, dc = 0} = f(k, i, st); return [i, b, s, w, t, stock, s * 300 - dc, w * 300, s * 300 - dc - (s + w) * 200, dc]; })]); });
  return E.recommendAll(E.prepare({dates: DATES, cols: ['日', '仕入数', '販売数', '廃棄数', '品切分', '在庫数', '販売高', '廃棄高', '荒利益高', '値引額'], rows}, DAYS, stores));
}
test('まとめて減らす：1商品では廃棄が1回だけでも、カテゴリの合計で根拠がそろえば提案する', () => {
  const c = shop(20, (k, i) => (i === (k * 5 + 9) % 28 ? {b: 4, s: 3, w: 1, stock: 6} : {b: 4, s: 4, stock: 6}));
  assert.ok(c.items.every((x) => x.rec.gain === 0), '商品別の提案は出ない'); assert.equal(c.groups.length, 1);
  const g = c.groups[0]; assert.ok(g.items.length >= 5 && g.gain > 0 && g.gain <= g.raw && g.plan.every((v) => v <= 0) && g.conf <= 2);
  near(g.weeks.reduce((a, b) => a + b, 0), g.raw); near(g.gSale + g.gWaste + g.gMark, g.raw); assert.ok(g.items.every((x) => x.group === g));
});
test('まとめて減らす：商品別の提案がある商品は対象にしない。根拠がなければ提案しない', () => {
  const c = shop(12, (k, i) => (k < 6 ? {b: 5, s: 3, w: 2, stock: 0} : i === (k * 5 + 9) % 28 ? {b: 4, s: 3, w: 1, stock: 6} : {b: 4, s: 4, stock: 6}));
  assert.ok(c.items.filter((x) => x.rec.gain > 0).length >= 6); c.groups.forEach((g) => g.items.forEach((x) => assert.equal(x.rec.gain, 0)));
  assert.equal(shop(20, () => ({b: 4, s: 4, stock: 0})).groups.length, 0);
});
test('値引の出し方の店舗差：同じ在庫の売り方で値引だけ2倍の店はプラス、差のない店どうしは0', () => {
  const f = (big) => (k, i, st) => (i % 2 ? {b: 0, s: 2, stock: 0, dc: (i >> 1) % 3 === st ? (st === 0 ? big : 30) : 0} : {b: 4, s: 2, stock: 2}), S = ['A店', 'B店', 'C店'];
  const a = shop(8, f(60), S), d = E.storeDiff(a, a.items); assert.ok(d[0].diff > 0 && d[1].diff < 0); near(d[0].expect * 2, d[0].actual, d[0].actual * 0.15); near(d[0].share, 0.5);
  assert.ok(d[0].depth > d[0].depthAll && d[1].depth < d[1].depthAll, '1回の値引が大きい'); near(d[0].freq, d[1].freq, 0.12);
  const w = [0, 7, 14, 21].map((q) => E.storeDiff(a, a.items, [q, q + 7])[0]); near(w.reduce((t, q) => t + q.actual, 0), d[0].actual);
  const b = shop(8, f(30), S); E.storeDiff(b, b.items).forEach((q) => assert.ok(Math.abs(q.diff) <= q.actual * 0.3));
});
test('前後比較：まとめて減らした商品は合計で比べ、売変IIIの変化も出す', () => {
  const c = shop(6, (k, i) => ({b: 4, s: i < 14 ? 2 : 3, w: i < 14 ? 2 : 1, stock: 0, dc: i < 14 ? 40 : 10})), r = E.beforeAfter(E.merge(c.items.slice(0, 5)), DATES[14], c);
  assert.ok(r.ok); near(r.before.sale, 10); near(r.after.sale, 15); near(r.before.bai, 5 * (2 * 300 + 40)); near(r.after.bai, 5 * (300 + 10)); assert.equal(r.peers, 1);
});
