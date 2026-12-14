// report/index.html の表示・集計チェック（Playwright）
// 使い方: AICO_PASSWORD=xxxx node tests/check_report.js
// （playwright が必要。先に scripts/build_report_data.py で report/data/*.json を作っておくこと。外部通信はしません）
const path = require('path');
const fs = require('fs');
const {chromium} = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const URL = 'file://' + path.join(ROOT, 'report', 'index.html');
const OUT = process.env.SHOT_DIR || '';
const PW = process.env.AICO_PASSWORD;   // パスワードはリポジトリに書かず、環境変数で渡す
if (!PW) { console.error('AICO_PASSWORD を指定してください（例: AICO_PASSWORD=xxxx node tests/check_report.js）'); process.exit(2); }
async function openUnlocked(p) {
  await p.goto(URL);
  await p.fill('#pw', '0000'); await p.click('#pwBtn'); await p.waitForFunction(() => /違います/.test(document.getElementById('lockMsg').textContent), null, {timeout: 20000});
  await p.fill('#pw', PW); await p.click('#pwBtn'); await p.waitForFunction(() => window.AICO_APP, null, {timeout: 20000});
}
const J = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'report', 'data', n + '.json'), 'utf8')).rows;
let fail = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FAIL ') + msg); if (!cond) fail++; };

(async () => {
  const b = await chromium.launch();
  // 1) 集計の一致（スクリプトの判定結果・期間合計と画面側の再計算）
  {
    const p = await b.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await openUnlocked(p);
    ok(true, '間違ったパスワードでは開かず、正しいパスワードで復号できる');
    const r = await p.evaluate(() => {
      const A = window.AICO_APP, I = A.ITEMS;
      const key = (x) => x.st + '|' + x.name;
      const pt = [0, 1, 2].map((i) => { const a = A.agg(I, i); return {waste: a['廃棄高'], sales: a['販売高'], wasteDay: a.wasteDay, gross: a['荒利益高'], grossDay: a.grossDay, grossRate: a.gross}; });
      const T = A.agg(I, 'all'), wc = I.reduce((a, x) => a + x.wasteCost, 0);
      return {inc: I.filter((x) => x.type === 'inc').map(key), dec: I.filter((x) => x.type === 'dec' && x.sub === 'main').map(key),
        dow: I.filter((x) => x.type === 'dow').map(key), cont: I.filter((x) => x.sub === 'cont').length, pt,
        opp: I.filter((x) => x.type === 'inc').reduce((a, x) => a + x.opp, 0),
        wcTot: T.wasteCost, wcSum: wc, cr: T.costRate, oppG: I.filter((x) => x.type === 'inc').every((x) => x.oppGross <= x.opp && x.oppGross >= 0)};
    });
    const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
    ok(same(r.inc, J('chance_items').map((x) => x.id)), `発注増 ${r.inc.length}品 がスクリプトのチャンス商品と一致`);
    ok(same(r.dec, J('waste_items').map((x) => x.id)), `発注減（通常）${r.dec.length}品 がスクリプトの減らす単品と一致`);
    ok(same(r.dow, J('mixed_items').map((x) => x.id)), `曜日調整 ${r.dow.length}品 がスクリプトの振り分け単品と一致`);
    const pt = J('period_total');
    pt.forEach((x, i) => ok(Math.abs(x['廃棄高'] - r.pt[i].waste) < 1 && Math.abs(x['販売高'] - r.pt[i].sales) < 1 && Math.abs(x['1日廃棄高'] - r.pt[i].wasteDay) < 1, `${x['期間']} の廃棄高・販売高・1日廃棄高が period_total と一致`));
    pt.forEach((x, i) => ok(Math.abs(x['荒利益高'] - r.pt[i].gross) < 1 && Math.abs(x['1日荒利益高'] - r.pt[i].grossDay) < 1 && Math.abs(x['荒利益率'] - r.pt[i].grossRate * 100) < 0.01, `${x['期間']} の荒利益高 ${x['荒利益高']}・1日荒利益高・荒利益率 ${x['荒利益率']}% がスクリプトと一致`));
    ok(r.cr > 0.5 && r.cr < 0.9 && Math.abs(r.wcSum - r.wcTot) / r.wcTot < 0.1, `廃棄で失った荒利益（推定）：全体 ${Math.round(r.wcTot)}・単品の合計 ${Math.round(r.wcSum)}（推定原価率 ${(r.cr * 100).toFixed(1)}%）`);
    ok(r.oppG, '機会損失の荒利益換算は 0以上・機会損失以下');
    const opp = J('chance_items').reduce((a, x) => a + x['機会売上'], 0);
    ok(Math.abs(opp - r.opp) < 5, `機会損失の合計 ${Math.round(r.opp)} がスクリプト ${Math.round(opp)} と一致`);
    console.log(`     継続廃棄（追加分）${r.cont}品`);
    // DIV／DEPT／CLASS／SUBCLASS：各分類の合計が全体と一致し、絞り込みがKPIの対象に効く
    const h = await p.evaluate(() => {
      const A = window.AICO_APP, I = A.ITEMS, tot = A.agg(I, 'all')['廃棄高'];
      const lv = ['div', 'dept', 'cls', 'scl'].map((l) => { const g = A.groupsOf(l, I); return {l, n: g.length, sum: g.reduce((a, v) => a + A.agg(I.filter((x) => x[l] === v), 'all')['廃棄高'], 0)}; });
      const nested = I.every((x) => I.filter((y) => y.cls === x.cls).every((y) => y.dept === x.dept && y.div === x.div));
      A.ST.lv = 'dept'; A.ST.cat = '米飯'; A.render();
      const k = document.getElementById('kTitle').textContent;
      const exp = A.agg(I.filter((x) => x.dept === '米飯'), 'all').wasteDay;
      const shown = [...document.querySelectorAll('#kpis .kpi')].find((e) => /1日平均 廃棄高/.test(e.textContent)).querySelector('.v').textContent;
      A.ST.cat = ''; A.ST.lv = 'cat'; A.render();
      return {tot, lv, nested, k, exp: '¥' + Math.round(exp).toLocaleString('ja-JP'), shown};
    });
    h.lv.forEach((x) => ok(Math.abs(x.sum - h.tot) < 1, `${x.l}：${x.n}分類の廃棄高合計が全体 ${Math.round(h.tot)} と一致`));
    ok(h.nested, 'CLASS は1つの DEPT・DIV にだけ属する（階層が入れ子）');
    ok(/DEPT 米飯/.test(h.k) && h.shown === h.exp, `DEPT 米飯で絞ると KPI（1日廃棄高 ${h.shown}）が米飯だけの集計 ${h.exp} になる`);
    // 推移の日別データ（店舗×日）の廃棄高・荒利益高の合計が期間合計と一致
    const dd = J('days'), cols = JSON.parse(fs.readFileSync(path.join(ROOT, 'report', 'data', 'days.json'), 'utf8')).cols;
    const sumBy = (k) => dd.reduce((a, r) => a + r[cols.indexOf(k)], 0);
    ok(Math.abs(sumBy('廃棄高') - pt.reduce((a, x) => a + x['廃棄高'], 0)) < 1 && Math.abs(sumBy('荒利益高') - pt.reduce((a, x) => a + x['荒利益高'], 0)) < 1, `日別データの廃棄高 ${sumBy('廃棄高')}・荒利益高 ${sumBy('荒利益高')} が期間合計と一致`);
    ok(errs.length === 0, 'コンソールエラーなし ' + errs.join(' / '));
    await p.close();
  }
  // 2) 画面幅ごとの表示（横スクロール・はみ出し）
  for (const w of [375, 390, 430, 768, 1280]) {
    const p = await b.newPage({viewport: {width: w, height: 860}});
    const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await openUnlocked(p);
    const pages = ['overview', 'inc', 'dec', 'dow', 'detail'];
    for (let i = 0; i < pages.length; i++) {
      const sel = w >= 1024 ? `#tabs button:nth-child(${i + 1})` : `#bnav button:nth-child(${i + 1})`;
      await p.click(sel); await p.waitForTimeout(120);
      const m = await p.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const over = [...document.querySelectorAll('main *')].filter((e) => { if (e.closest('.tw') || !e.offsetParent) return false; const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1); }).slice(0, 3).map((e) => e.className || e.tagName);
        return {sw: document.documentElement.scrollWidth, vw, over};
      });
      ok(m.sw <= m.vw && m.over.length === 0, `${w}px ${pages[i]}：横スクロールなし（scrollWidth ${m.sw} / ${m.vw}）${m.over.length ? ' はみ出し:' + m.over.join(',') : ''}`);
      if (OUT) await p.screenshot({path: path.join(OUT, `${w}_${pages[i]}.png`), fullPage: true});
    }
    // 詳細の集計単位タブ（報告カテゴリ／DIV／DEPT／CLASS／SUBCLASS）
    for (let t = 1; t <= 5; t++) {
      await p.click(`#lvTabs button:nth-child(${t})`); await p.waitForTimeout(80);
      const m = await p.evaluate(() => ({sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth, rows: document.querySelectorAll('#catTable tr').length, th: document.getElementById('catTh').textContent}));
      ok(m.sw <= m.vw && m.rows > 0, `${w}px 詳細 ${m.th}タブ：${m.rows}行・横スクロールなし`);
      if (OUT) await p.screenshot({path: path.join(OUT, `${w}_detail_${m.th}.png`), fullPage: false});
    }
    // CLASS タブの行を押すと、その CLASS で絞り込まれる
    await p.click('#lvTabs button:nth-child(4)');
    await p.click(w >= 1024 ? '#catTable tr:first-child' : '#catCards .cc:first-child'); await p.waitForTimeout(80);
    const f = await p.evaluate(() => ({v: document.getElementById('fCat').value, lv: window.AICO_APP.ST.lv}));
    ok(f.lv === 'cls' && f.v.startsWith('cls\t'), `${w}px CLASS の行を押すと上部の分類が ${f.v.replace('\t', '：')} に切り替わる`);
    await p.selectOption('#fCat', ''); await p.click('#lvTop button:nth-child(1)');
    // 上部の階層タブ：押すとプルダウンがその階層の値だけになり、詳細の集計単位も切り替わる
    for (const [t, n] of [[2, 3], [3, 7], [4, 25], [5, 65], [1, 20]]) {
      await p.click(`#lvTop button:nth-child(${t})`);
      const q = await p.evaluate(() => ({opts: document.getElementById('fCat').options.length - 1, lb: document.getElementById('fCatLb').textContent, glv: window.AICO_APP.ST.glv, lv: window.AICO_APP.ST.lv, sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth}));
      ok(q.opts === n && q.glv === q.lv && q.sw <= q.vw, `${w}px 上部タブ「${q.lb}」：プルダウン${q.opts}件・詳細も同じ単位・横スクロールなし`);
    }
    // 店舗・期間・カテゴリを切り替えてもエラーが出ない
    for (const s of ['豊中服部元町一丁目', '吹田豊津中学校前', '新御堂筋上新田', '吹田青山台三丁目', '']) {
      await p.selectOption('#fStore', s); await p.selectOption('#fPer', '1'); { const t = s.length % 5, v = ['cat\tおにぎり', 'div\tデリカ', 'dept\t米飯', 'cls\tおにぎり', 'scl\tサンドイッチ'][t]; await p.click(`#lvTop button:nth-child(${t + 1})`); await p.selectOption('#fCat', v); }
      for (let i = 0; i < 5; i++) { await p.click(w >= 1024 ? `#tabs button:nth-child(${i + 1})` : `#bnav button:nth-child(${i + 1})`); }
      await p.selectOption('#fPer', 'all'); await p.selectOption('#fCat', '');
    }
    // 店舗別の推移（折れ線）：指標・単位を全部切り替えてもはみ出さず、データのある4店舗だけを描く
    await p.click(w >= 1024 ? '#tabs button:nth-child(1)' : '#bnav button:nth-child(1)');
    for (let m = 1; m <= 6; m++) for (let u = 1; u <= 3; u++) {
      await p.click(`#trMetric button:nth-child(${m})`); await p.click(`#trUnit button:nth-child(${u})`);
      const q = await p.evaluate(() => ({paths: document.querySelectorAll('#trChart path').length, lab: [...document.querySelectorAll('#trChart svg > text')].map((t) => t.textContent).join(' '), sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth, m: document.querySelector('#trMetric [aria-pressed=true]').textContent, u: document.querySelector('#trUnit [aria-pressed=true]').textContent}));
      if (m === 1 || u === 1) ok(q.paths === 4 && !/朝日町/.test(q.lab) && q.sw <= q.vw, `${w}px 推移 ${q.m}・${q.u}：4店舗の線・朝日町なし・横スクロールなし`);
    }
    ok(errs.length === 0, `${w}px 店舗・期間・分類（カテゴリ／DIV／DEPT／CLASS／SUBCLASS）切り替えでエラーなし ${errs.join(' / ')}`);
    await p.close();
  }
  await b.close();
  console.log(fail ? `\n${fail}件の失敗` : '\nすべて合格');
  process.exit(fail ? 1 : 0);
})();
