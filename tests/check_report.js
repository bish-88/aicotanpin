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
      const pt = [0, 1, 2].map((i) => { const a = A.agg(I, i); return {waste: a['廃棄高'], sales: a['販売高'], wasteDay: a.wasteDay}; });
      return {inc: I.filter((x) => x.type === 'inc').map(key), dec: I.filter((x) => x.type === 'dec' && x.sub === 'main').map(key),
        dow: I.filter((x) => x.type === 'dow').map(key), cont: I.filter((x) => x.sub === 'cont').length, pt,
        opp: I.filter((x) => x.type === 'inc').reduce((a, x) => a + x.opp, 0)};
    });
    const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
    ok(same(r.inc, J('chance_items').map((x) => x.id)), `発注増 ${r.inc.length}品 がスクリプトのチャンス商品と一致`);
    ok(same(r.dec, J('waste_items').map((x) => x.id)), `発注減（通常）${r.dec.length}品 がスクリプトの減らす単品と一致`);
    ok(same(r.dow, J('mixed_items').map((x) => x.id)), `曜日調整 ${r.dow.length}品 がスクリプトの振り分け単品と一致`);
    const pt = J('period_total');
    pt.forEach((x, i) => ok(Math.abs(x['廃棄高'] - r.pt[i].waste) < 1 && Math.abs(x['販売高'] - r.pt[i].sales) < 1 && Math.abs(x['1日廃棄高'] - r.pt[i].wasteDay) < 1, `${x['期間']} の廃棄高・販売高・1日廃棄高が period_total と一致`));
    const opp = J('chance_items').reduce((a, x) => a + x['機会売上'], 0);
    ok(Math.abs(opp - r.opp) < 5, `機会損失の合計 ${Math.round(r.opp)} がスクリプト ${Math.round(opp)} と一致`);
    console.log(`     継続廃棄（追加分）${r.cont}品`);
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
    // 店舗・期間・カテゴリを切り替えてもエラーが出ない
    for (const s of ['豊中服部元町一丁目', '吹田豊津中学校前', '新御堂筋上新田', '吹田青山台三丁目', '']) {
      await p.selectOption('#fStore', s); await p.selectOption('#fPer', '1'); await p.selectOption('#fCat', 'おにぎり');
      for (let i = 0; i < 5; i++) { await p.click(w >= 1024 ? `#tabs button:nth-child(${i + 1})` : `#bnav button:nth-child(${i + 1})`); }
      await p.selectOption('#fPer', 'all'); await p.selectOption('#fCat', '');
    }
    ok(errs.length === 0, `${w}px 店舗・期間・カテゴリ切り替えでエラーなし ${errs.join(' / ')}`);
    await p.close();
  }
  await b.close();
  console.log(fail ? `\n${fail}件の失敗` : '\nすべて合格');
  process.exit(fail ? 1 : 0);
})();
