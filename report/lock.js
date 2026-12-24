/* パスワード画面。データは AES-256-GCM で暗号化され、正しいパスワードのときだけブラウザ内で復号する。
 * 注意：これは「見えにくくする」仕組みで、本当のアクセス制御ではない（README「データの取り扱い」を参照）。 */
(() => {
  'use strict';
  const E = window.AICO_ENC, $ = (i) => document.getElementById(i), form = $('lockForm'), pw = $('pw'), msg = $('lockMsg'), btn = $('pwBtn');
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function unlock(pass) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({name: 'PBKDF2', salt: b64(E.salt), iterations: E.iter, hash: 'SHA-256'}, base, {name: 'AES-GCM', length: 256}, false, ['decrypt']);
    const raw = await crypto.subtle.decrypt({name: 'AES-GCM', iv: b64(E.iv)}, key, b64(E.ct));
    return JSON.parse(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
  }
  async function open(pass, remember) {
    btn.disabled = true; msg.textContent = '確認しています…';
    let data;
    try { data = await unlock(pass); } catch (e) {
      btn.disabled = false; msg.textContent = 'パスワードが違います'; pw.select(); try { sessionStorage.removeItem('aico-pw'); } catch (x) { /* */ } return;
    }
    if (!data.daily) { btn.disabled = false; msg.textContent = 'データが古い形式です。scripts/build_report_data.py で data.enc.js を作り直してください。'; return; }
    if (remember) { try { sessionStorage.setItem('aico-pw', pass); } catch (x) { /* 保存できなくても続行 */ } }
    msg.textContent = '集計しています…';
    await new Promise((r) => setTimeout(r, 0));
    $('lock').hidden = true; $('app').hidden = false;
    window.AICO_START(data);
  }
  if (!E || !window.crypto || !crypto.subtle || typeof DecompressionStream === 'undefined') {
    msg.textContent = !E ? 'データ（data/data.enc.js）を読み込めませんでした。' : 'このブラウザは暗号化に対応していません。最新のブラウザで開いてください。';
    btn.disabled = true; return;
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); open(pw.value.trim(), true); });
  let saved = null; try { saved = sessionStorage.getItem('aico-pw'); } catch (x) { /* */ }
  if (saved) open(saved, false); else pw.focus();
})();
