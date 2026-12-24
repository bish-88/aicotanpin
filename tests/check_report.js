// report/ の表示・集計チェック（Playwright）。外部通信はしません。
// 使い方: AICO_PASSWORD=xxxx node tests/check_report.js
// 先に scripts/build_report_data.py で report/data/ の平文JSON（コミットされない）と data.enc.js を作っておくこと。
const path = require('path'), fs = require('fs'), {chromium} = require('playwright');
const ROOT = path.resolve(__dirname, '..'), URL_ = 'file://' + path.join(ROOT, 'report', 'index.html'), PW = process.env.AICO_PASSWORD;
if (!PW) { console.error('AICO_PASSWORD を指定してください'); process.exit(2); }
const raw = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'report', 'data', n + '.json'), 'utf8')), J = (n) => raw(n).rows;
let fail = 0, n = 0; const ok = (c, m) => { n++; if (!c) { fail++; console.log('FAIL ' + m); } else if (process.env.VERBOSE) console.log('OK   ' + m); };
const PAGES = ['home', 'stores', 'actions', 'week', 'items', 'sim', 'pdca', 'analysis', 'data'];
const BADTXT = /NaN|undefined|Infinity|\[object|null/;
async function open(b, w, h = 860) {
  const c = await b.newContext({viewport: {width: w, height: h}}), p = await c.newPage(); p.errs = [];
  p.on('pageerror', (e) => p.errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') p.errs.push(m.text()); }); p.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) p.errs.push('外部通信 ' + r.url()); });
  await p.goto(URL_); return p;
}
const unlock = async (p) => { await p.fill('#pw', PW); await p.click('#pwBtn'); await p.waitForFunction(() => window.AICO_APP, null, {timeout: 60000}); };
const layout = (p) => p.evaluate(() => { const vw = document.documentElement.clientWidth; return {sw: document.documentElement.scrollWidth, vw, txt: document.querySelector('main').innerText, over: [...document.querySelectorAll('main *, header *')].filter((e) => !e.closest('.tw') && !e.closest('svg') && e.getClientRects().length && (e.getBoundingClientRect().right > vw + 1 || e.getBoundingClientRect().left < -1)).slice(0, 3).map((e) => e.className || e.tagName)}; });

async function numbers(b) {
  const p = await open(b, 1280);
  await p.fill('#pw', 'wrong-password'); await p.click('#pwBtn'); await p.waitForFunction(() => /違います/.test(document.getElementById('lockMsg').textContent), null, {timeout: 60000});
  ok(await p.evaluate(() => !window.AICO_APP && document.getElementById('app').hidden), '間違ったパスワードでは開かない'); await unlock(p);
  const r = await p.evaluate(() => {
    const A = window.AICO_APP, I = A.ITEMS, L = A.L, key = (x) => x.key, s = (a) => a.reduce((x, y) => x + y, 0), T = L.aggP(I, 'all');
    return {inc: I.filter((x) => x.jt === 'inc').map(key), dec: I.filter((x) => x.js === 'main').map(key), dow: I.filter((x) => x.jt === 'dow').map(key), opp: s(I.filter((x) => x.jt === 'inc').map((x) => x.opp)),
      pt: [0, 1, 2].map((i) => L.aggP(I, i)), T, stats: I.map((x) => [x.key, x.cls, x.T, x.PS, x.DW, x.med]),
      lv: ['cat', 'div', 'dept', 'cls', 'scl'].map((l) => { const g = L.groupsOf(l, I); return [l, g.length, s(g.map((v) => L.aggP(I.filter((x) => x[l] === v), 'all').wy))]; }),
      parts: I.filter(A.isAct).every((x) => { const q = A.parts(x), S = x.rec.sim; return Math.abs(q.sale + q.waste + q.adj - x.rec.gain) < 1e-6 && Math.abs(S.std.dSale * x.margin - S.std.dWaste * x.cost - S.std.gain) < 1e-6 && x.rec.gain <= S.std.gain && S.low.gain <= S.std.gain + 1e-6 && S.std.gain <= S.high.gain + 1e-6; }),
      lost: I.every((x) => x.lostQty[0] <= x.lostQty[1] + 1e-9 && x.lostQty[1] <= x.lostQty[2] + 1e-9 && x.lostGross[1] <= x.lostYen[1] + 1e-9), few: I.filter((x) => A.isAct(x) && (x.orderDays < 7 || x.ended)).length, short: I.filter((x) => A.isAct(x) && x.rec.target < 14 && x.rec.conf > 2).length, gross: I.filter((x) => x.costKnown).reduce((a, x) => { const e = Math.abs(x.y - (x.sale + x.waste) * x.cost - x.g); return a + e; }, 0) / T.g, nact: I.filter(A.isAct).length};
  });
  const same = (a, q) => a.length === q.length && a.every((x) => q.includes(x));
  ok(same(r.inc, J('chance_items').map((x) => x.id)), `従来判定：早い品切れ ${r.inc.length}品がスクリプトと一致`); ok(same(r.dec, J('waste_items').map((x) => x.id)), `従来判定：廃棄 ${r.dec.length}品が一致`); ok(same(r.dow, J('mixed_items').map((x) => x.id)), `従来判定：両方 ${r.dow.length}品が一致`);
  ok(Math.abs(r.opp - J('chance_items').reduce((a, x) => a + x['機会売上'], 0)) < 5, '従来の機会損失の合計が一致');
  J('period_total').forEach((x, i) => { const q = r.pt[i]; ok(Math.abs(q.wy - x['廃棄高']) < 1 && Math.abs(q.y - x['販売高']) < 1 && Math.abs(q.g - x['荒利益高']) < 1 && Math.abs(q.gr * 100 - x['荒利益率']) < 0.01, `${x['期間']} の販売高・廃棄高・荒利益高・荒利益率がスクリプトと一致`); });
  // 単品の全集計値（合計・期間別・曜日別）が、スクリプトの集計と1件ずつ一致
  const it = raw('items'), m = new Map(r.stats.map((x) => [x[0] + '|' + x[1], x])), K = it.stats.slice(0, 11); let bad = 0;
  it.rows.forEach((q) => { const x = m.get(q[0] + '|' + q[4] + '|' + q[2]); if (!x) { bad++; return; } const eq = (o, a) => K.every((k, i) => o[k] === a[i]); if (!eq(x[2], q[5]) || !q[7].every((a, i) => eq(x[3][i], a)) || !q[8].every((a, i) => eq(x[4][i], a))) bad++; });
  ok(bad === 0, `単品 ${it.rows.length}件の集計値がすべて一致（不一致 ${bad}）`);
  r.lv.forEach(([l, k, v]) => ok(Math.abs(v - r.T.wy) < 1, `${l}：${k}分類の合計が全体と一致`));
  const dd = raw('days'), sum = (k) => dd.rows.reduce((a, q) => a + q[dd.cols.indexOf(k)], 0); ok(sum('廃棄高') === r.T.wy && sum('荒利益高') === r.T.g && sum('販売高') === r.T.y, '店舗×日の合計と一致');
  ok(r.parts, '改善見込みの内訳の合計が見込み額と一致し、悲観≤標準≤楽観（二重計上なし）'); ok(r.lost, '機会損失は 下限≤標準≤上限、荒利≤売上'); ok(r.few === 0, '発注7日未満・発注終了の商品に数値の提案なし'); ok(r.short === 0, '対象14日未満の提案に信頼度「高」なし'); ok(r.gross < 0.02, `荒利益＝販売高−（販売＋廃棄）×原価 の誤差 ${(r.gross * 100).toFixed(2)}%`);
  console.log(`     提案 ${r.nact}品`);
  // 分類で絞ると KPI が変わる
  await p.click('#lvTop button:nth-child(3)'); await p.selectOption('#fCat', '米飯'); const k = await p.evaluate(() => [document.querySelector('#kpis .kpi:nth-child(5) .v').textContent, AICO_UI.f.yen(AICO_APP.L.aggP(AICO_APP.ITEMS.filter((x) => x.dept === '米飯'), 'all').wd)]); ok(k[0] === k[1], 'DEPT 米飯で絞ると廃棄高KPIが米飯だけの値になる');
  ok(!p.errs.length, 'エラーなし ' + p.errs.slice(0, 2)); await p.context().close();
}

async function width(b, w) {
  const p = await open(b, w); await unlock(p);
  const chk = async (t) => { const m = await layout(p); ok(m.sw <= m.vw && !m.over.length, `${w}px ${t}：はみ出しなし ${m.over}`); const q = m.txt.match(BADTXT); ok(!q, `${w}px ${t}：表示の崩れた文字なし ${q || ''}`); };
  for (const g of PAGES) {
    if (w >= 1024) await p.click(`#tabs [data-p=${g}]`); else if (await p.$(`#bnav [data-p=${g}]`)) await p.click(`#bnav [data-p=${g}]`); else { await p.click('#bnav [data-p=menu]'); await p.click(`#dlg [data-p=${g}]`); }
    await p.waitForTimeout(80); await chk(g);
  }
  // 種類の違う商品の詳細
  for (const t of ['inc', 'dec', 'check', 'keep', 'ended']) { await p.evaluate((q) => AICO_APP.openItem(AICO_APP.ITEMS.find((x) => x.rec.type === q)), t); await p.waitForTimeout(80); await chk('商品詳細 ' + t); }
  // 店舗・期間・分類・モードの切り替え
  for (const [i, s] of ['豊中服部元町一丁目', '吹田豊津中学校前', '新御堂筋上新田', '吹田青山台三丁目'].entries()) for (const mode of ['sc', 'store']) { await p.evaluate(([q, i2, m, g]) => { const S = AICO_APP.ST; Object.assign(S, {store: q, mode: m, per: [0, 1, 2, 'all'][i2], lv: ['div', 'cls', 'scl', 'cat'][i2], cat: ''}); S.cat = AICO_APP.L.groupsOf(S.lv, AICO_APP.ITEMS)[i2]; g.forEach((z) => AICO_APP.go(z)); AICO_APP.go('home'); }, [s, i, mode, PAGES]); await chk(`${s}・${mode}`); }
  ok(!p.errs.length, `${w}px エラーなし ${p.errs.slice(0, 2)}`); await p.context().close();
}

async function flows(b) {
  const p = await open(b, 390); await unlock(p);
  await p.click('#mode button:nth-child(2)'); ok(/どの店舗/.test(await p.innerText('main')), '店長モードは最初に店舗を選ぶ'); await p.click('main .menu button:nth-child(3)'); ok(await p.evaluate(() => AICO_APP.ST.store === '新御堂筋上新田' && ![...document.querySelectorAll('#fStore option')].some((o) => o.value === '')), '店長モードでは自店舗だけを表示');
  await p.reload(); await p.waitForFunction(() => window.AICO_APP, null, {timeout: 60000}); ok(await p.evaluate(() => AICO_APP.ST.mode === 'store' && AICO_APP.ST.store === '新御堂筋上新田'), '選んだモードと店舗を記憶');
  await p.click('.card .nm'); ok(await p.evaluate(() => AICO_APP.ST.page === 'item'), '商品名から詳細へ');
  const h = await p.innerText('.hero h2'); await p.goBack(); ok(await p.evaluate(() => AICO_APP.ST.page === 'home'), '戻るボタンで元の画面へ'); await p.goForward(); ok(await p.innerText('.hero h2') === h, '進むで同じ商品');
  // シミュレーター
  const g = () => p.evaluate(() => document.querySelector('.scen').innerText); const bt = (t) => p.getByRole('button', {name: t, exact: true}).click(); await bt('0に戻す'); const g0 = await g(); await bt('毎日 ＋1'); const g1 = await g(); ok(g0 !== g1, 'シミュレーターの値が変わる'); await p.click('text=複数商品の合計に追加');
  await p.evaluate(() => AICO_APP.go('sim')); ok(/合計/.test(await p.innerText('main table')), '複数商品の合計に入る');
  // 対応状況 → 効果検証 → CSV の往復
  await p.evaluate(() => AICO_APP.go('actions')); await p.selectOption('.card select.st', '2'); await p.evaluate(() => AICO_APP.go('pdca')); ok(/データがまだありません/.test(await p.innerText('main')), '実施日がデータより後なら比較しない');
  await p.fill('main .card input[type=date]', '2026-12-07'); await p.dispatchEvent('main .card input[type=date]', 'change'); const t = await p.innerText('main'); ok(/まだ判断できません/.test(t) && /言い切れません/.test(t) && !BADTXT.test(t), '前後比較に日数不足と断定できない旨を表示');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('text=CSVを書き出す')]), csv = fs.readFileSync(await d.path(), 'utf8'); ok(csv.startsWith('\ufeff') && /対応済み/.test(csv) && !/(^|,)"[=+\-@]/m.test(csv), 'CSVを書き出せる（式として実行される値なし）');
  const rt = await p.evaluate((c) => { const J = () => JSON.stringify(Object.values(AICO_APP.LOG).map((o) => Object.entries(o).sort())), a = J(); localStorage.removeItem('aico-actions'); for (const k in AICO_APP.LOG) delete AICO_APP.LOG[k]; AICO_APP.importCsv(c); return [a, J()]; }, csv); ok(rt[0] === rt[1], 'CSVを読み込むと元に戻る');
  await p.evaluate(() => AICO_APP.importCsv('a,b\n1,2')); await p.evaluate(() => { location.hash = '#item/%E0%A4%A'; }); await p.waitForTimeout(100); ok(!p.errs.length, '不正なCSV・URLでもエラーなし ' + p.errs);
  // 検索・設定・レポート
  await p.evaluate(() => AICO_APP.go('items')); await p.fill('input[type=search]', 'おにぎり'); await p.waitForTimeout(400); ok((await p.$$eval('main .card .nm', (e) => e.map((x) => x.textContent))).every((x) => /おにぎり/.test(x)), '商品検索');
  await p.evaluate(() => AICO_APP.go('analysis')); await p.click('text=判定基準'); await p.fill('input[name=waste_rate]', '30'); await p.click('text=保存して再計算'); ok(await p.evaluate(() => AICO_APP.L.SET.waste_rate === 30 && AICO_APP.ITEMS.filter((x) => x.js === 'main').length < 36), '判定基準を変えると抽出が変わる');
  const rep = await p.evaluate(() => { const A = AICO_APP, out = []; for (const s of ['', ...A.ctx.stores]) { A.ST.mode = 'sc'; A.ST.store = s; out.push(A.report(A.L.scope())); } A.ST.cat = '（なし）'; out.push(A.report(A.L.scope())); return out; }); rep.slice(0, 5).forEach((q, i) => { const ls = q.secs.flatMap((z) => z[1]); ok(q.secs.length === 6 && !BADTXT.test(q.text) && new Set(ls).size === ls.length, `レポート${i}：6項目・重複なし`); }); ok(rep[5].secs.length === 0, 'データなしの条件でも壊れない');
  await p.context().close();
}

(async () => {
  const b = await chromium.launch(), t = Date.now(), run = (f, ...a) => f(b, ...a).catch((e) => { fail++; console.log(`FAIL ${f.name} ${a}: ${e.message.split('\n').slice(0, 3).join(' ')}`); });
  await Promise.all([run(numbers), run(flows)]); await Promise.all([375, 390, 430].map((w) => run(width, w))); await Promise.all([768, 1024, 1440].map((w) => run(width, w)));
  await b.close(); console.log(`${n}項目中 ${fail}件の失敗（${((Date.now() - t) / 1000).toFixed(0)}秒）`); process.exit(fail ? 1 : 0);
})();
