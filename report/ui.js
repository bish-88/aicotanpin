/* 画面の部品：書式・DOM・グラフ。データの中身には依存しない */
(() => {
  'use strict';
  const ok = (v) => v != null && isFinite(v);
  const f = {
    yen: (v) => !ok(v) ? '—' : (v < 0 && Math.round(v) !== 0 ? '−' : '') + '¥' + Math.abs(Math.round(v)).toLocaleString('ja-JP'),
    syen: (v) => !ok(v) ? '—' : (Math.round(v) > 0 ? '＋' : Math.round(v) < 0 ? '−' : '') + '¥' + Math.abs(Math.round(v)).toLocaleString('ja-JP'),
    n0: (v) => !ok(v) ? '—' : Math.round(v).toLocaleString('ja-JP'),
    n1: (v) => !ok(v) ? '—' : (+v).toFixed(1),
    sn1: (v) => !ok(v) ? '—' : (v >= 0.05 ? '＋' : v <= -0.05 ? '−' : '±') + Math.abs(v).toFixed(1),
    pct: (v, d = 1) => !ok(v) ? '—' : (v * 100).toFixed(d) + '%',
    spct: (v) => !ok(v) ? '—' : (v > 0 ? '＋' : v < 0 ? '−' : '±') + Math.abs(v * 100).toFixed(1) + '%',
    spt: (v) => !ok(v) ? '—' : (v > 0 ? '＋' : v < 0 ? '−' : '±') + Math.abs(v * 100).toFixed(1) + 'pt',
    hm: (m) => m == null ? '—' : `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`,
    md: (iso) => iso ? `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}` : '—',
  };
  const $ = (id) => document.getElementById(id);
  /** h('div.cls', {属性}, 子…)。文字列は必ずテキストとして入る（HTMLとして解釈しない） */
  function h(tag, attr, ...kids) {
    const [t, ...cls] = tag.split('.'), e = document.createElement(t || 'div');
    if (cls.length) e.className = cls.join(' ');
    if (attr != null && (typeof attr !== 'object' || attr instanceof Node || Array.isArray(attr))) { kids.unshift(attr); attr = null; }
    for (const k in attr || {}) {
      const v = attr[k]; if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className += (e.className ? ' ' : '') + v;
      else if (k === 'value' || k === 'checked' || k === 'disabled') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    add(e, kids); return e;
  }
  function add(e, kids) { for (const k of kids.flat(9)) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k).replace(/([＋−±])¥/g, '$1\u2060¥')); return e; }   // 符号と¥の間で改行させない
  const put = (box, ...kids) => { box.replaceChildren(); return add(box, kids); };   // null は無視して中身を入れ替える
  const NS = 'http://www.w3.org/2000/svg';
  const s = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) if (a[k] != null) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
  const INK = '#111827', MUTE = '#64748b', GRID = '#e5e7eb';

  const btn = (label, on, cls, attr) => h('button' + (cls ? '.' + cls : ''), Object.assign({type: 'button', onclick: on}, attr), label);
  const chips = (list, cur, on, label) => h('div.chips', {role: 'group', 'aria-label': label}, list.map(([k, t, cls]) => btn(t, () => on(k), 'chip' + (cls ? '.' + cls : ''), {'aria-pressed': String(k === cur)})));
  const select = (opts, cur, on, label) => { const e = h('select', {'aria-label': label, onchange: () => on(e.value)}, opts.map(([v, t]) => h('option', {value: v}, t))); e.value = cur; return e; };
  const sec = (title, sub, ...kids) => h('section.sec', h('div.sh', h('h2', title), sub ? h('p', sub) : null), kids);
  const kv = (list) => h('dl.kv', list.filter(Boolean).map(([k, v, cls]) => h('div', h('dt', k), h('dd', {class: cls}, v))));
  const table = (head, rows, opt = {}) => h('div.tw', {tabindex: 0, role: 'region', 'aria-label': opt.label || '表'}, h('table', h('thead', h('tr', head.map((c) => h('th', {class: c[1], scope: 'col'}, c[0])))),
    h('tbody', rows.length ? rows : h('tr', h('td.l', {colspan: head.length}, '条件に合うデータはありません')))));

  /** 画面に入ってから描く（グラフの遅延描画） */
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); const fn = e.target._draw; if (fn) fn(); } }), {rootMargin: '200px'}) : null;
  function lazy(box, fn) { box._draw = () => { box._drawn = true; box.replaceChildren(); fn(box); }; if (io) io.observe(box); else requestAnimationFrame(box._draw); return box; }
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => document.querySelectorAll('.chart').forEach((b) => { if (b._drawn && b._w !== b.clientWidth) b._draw(); }), 150); });

  const niceStep = (span, n) => { const raw = span / n || 1, mag = Math.pow(10, Math.floor(Math.log10(raw))); return [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw - 1e-12); };
  const short = (v) => Math.abs(v) >= 10000 ? (v / 10000).toFixed(v % 10000 ? 1 : 0) + '万' : Math.round(v).toLocaleString('ja-JP');
  function tooltip(box, svg, n, xOf, W, body, onMove) {
    const tt = h('div.tt'); tt.hidden = true; box.append(tt);
    const show = (ev) => {
      const r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) * W / r.width;
      let i = 0, best = Infinity; for (let j = 0; j < n; j++) { const d = Math.abs(xOf(j) - sx); if (d < best) { best = d; i = j; } }
      tt.replaceChildren(...body(i)); tt.hidden = false; onMove(i);
      const px = xOf(i) * r.width / W, tw = tt.offsetWidth, bw = box.clientWidth;
      tt.style.left = Math.max(0, Math.min(bw - tw, px + 12 + tw > bw ? px - tw - 12 : px + 12)) + 'px';
    };
    svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', () => { tt.hidden = true; onMove(null); });
  }
  const dot = (c) => h('i.dot', {style: `background:${c}`});

  /** 折れ線。series:[{name,color,v,dim,bold}] */
  function line(box, {xs, series, fmt, tick, zero, height, title}) {
    const W = Math.max(280, box.clientWidth || 600), nar = W < 560, one = series.length === 1; box._w = box.clientWidth;
    const H = height || (nar ? 220 : 270), L = nar ? 42 : 54, R = one ? 16 : nar ? 92 : 124, T = 12, B = 24;
    const all = series.flatMap((x) => x.v).filter(ok);
    if (!all.length) { box.append(h('p.muted', 'データがありません')); return; }
    let lo = Math.min(...all), hi = Math.max(...all); if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); } if (hi === lo) hi = lo + 1;
    const st = niceStep(hi - lo, 4); lo = Math.floor(lo / st) * st; hi = Math.ceil(hi / st) * st;
    const X = (i) => L + (xs.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (xs.length - 1)), Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const g = s('svg', {viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title});
    for (let v = lo; v <= hi + st / 2; v += st) { g.append(s('line', {x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: Math.abs(v) < st / 1e6 && lo < 0 ? '#94a3b8' : GRID})); g.append(s('text', {x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: MUTE}, (tick || short)(v))); }
    const ev = Math.ceil(xs.length / (nar ? 5 : 10));
    xs.forEach((x, i) => { const last = i === xs.length - 1; if (last || (i % ev === 0 && xs.length - 1 - i >= ev * 0.7)) g.append(s('text', {x: X(i), y: H - 6, 'text-anchor': 'middle', 'font-size': 10.5, fill: MUTE}, x)); });
    const ends = [];
    series.forEach((q) => {
      let d = '', pen = false; q.v.forEach((y, i) => { if (!ok(y)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(y).toFixed(1)}`; pen = true; });
      const k = s('g', {opacity: q.dim ? 0.3 : 1}); k.append(s('path', {d, fill: 'none', stroke: q.color, 'stroke-width': q.bold ? 3 : 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round'}));
      let li = q.v.length - 1; while (li >= 0 && !ok(q.v[li])) li--;
      if (li >= 0) { k.append(s('circle', {cx: X(li), cy: Y(q.v[li]), r: 4, fill: q.color, stroke: '#fff', 'stroke-width': 2})); ends.push({q, y: Y(q.v[li]), val: q.v[li]}); }
      g.append(k);
    });
    if (!one) {
      ends.sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
      const ov = ends.length ? ends[ends.length - 1].y - (H - B) : 0; if (ov > 0) ends.forEach((e) => { e.y -= ov; });
      ends.forEach((e) => g.append(s('text', {class: 'endlab', x: W - R + 8, y: e.y + 4, 'font-size': nar ? 11 : 12, fill: INK, 'font-weight': e.q.bold ? 800 : 600, opacity: e.q.dim ? 0.45 : 1}, `${e.q.name} ${fmt(e.val)}`)));
    }
    const cr = s('line', {y1: T, y2: H - B, stroke: '#94a3b8', 'stroke-dasharray': '3 3', visibility: 'hidden'}); g.append(cr);
    box.append(g);
    tooltip(box, g, xs.length, X, W, (i) => [h('b', xs[i]), ...series.map((q) => h('div', dot(q.color), `${q.name}　${ok(q.v[i]) ? fmt(q.v[i]) : 'データなし'}`))], (i) => { if (i == null) cr.setAttribute('visibility', 'hidden'); else { cr.setAttribute('x1', X(i)); cr.setAttribute('x2', X(i)); cr.setAttribute('visibility', 'visible'); } });
  }

  /** 縦棒（series を横に並べる）＋仕入の目印（mark）。marksTop は上段に出す記号 */
  function bars(box, {xs, series, mark, top, foot, fmt, tick, title, extra, height, showVal}) {
    const W = Math.max(280, box.clientWidth || 600), nar = W < 560; box._w = box.clientWidth;
    const TP = top ? 26 : 10, H = (height || (nar ? 210 : 240)), L = nar ? 30 : 40, R = 6, B = foot ? 36 : 22;
    const all = series.flatMap((q) => q.v).concat(mark ? mark.v : []).filter(ok);
    let hi = Math.max(1, ...all), lo = Math.min(0, ...all); const st = Math.max(lo === 0 && hi <= 5 && !tick ? (hi <= 2 ? 0.5 : 1) : 0, niceStep(hi - lo, 4)); hi = Math.ceil(hi / st) * st; lo = Math.floor(lo / st) * st;
    const bw = (W - L - R) / xs.length, X = (i) => L + bw * (i + 0.5), Y = (v) => TP + (H - TP - B) * (1 - (v - lo) / (hi - lo));
    const g = s('svg', {viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title});
    for (let v = lo; v <= hi + st / 2; v += st) { g.append(s('line', {x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: Math.abs(v) < 1e-9 ? '#94a3b8' : GRID})); g.append(s('text', {x: L - 5, y: Y(v) + 4, 'text-anchor': 'end', 'font-size': 10, fill: MUTE}, (tick || ((q) => +q.toFixed(1)))(v))); }
    const hl = s('rect', {y: TP, height: H - TP - B, width: bw, fill: '#64748b', opacity: 0.08, visibility: 'hidden'}); g.append(hl);
    const inner = Math.min(44, bw * 0.78), w = Math.max(1.5, (inner - 1.5 * (series.length - 1)) / series.length);
    xs.forEach((x, i) => {
      series.forEach((q, j) => {
        const v = q.v[i]; if (!ok(v) || v === 0) return;
        const x0 = X(i) - inner / 2 + j * (w + 1.5), y0 = Math.min(Y(v), Y(0)), hh = Math.max(1, Math.abs(Y(v) - Y(0)));
        g.append(s('rect', {x: x0, y: y0, width: w, height: hh, rx: Math.min(3, w / 3), fill: typeof q.color === 'function' ? q.color(v) : q.color}));
        if (showVal) g.append(s('text', {x: x0 + w / 2, y: y0 - 3, 'text-anchor': 'middle', 'font-size': 9.5, fill: INK}, fmt(v)));
      });
      if (mark && ok(mark.v[i]) && mark.v[i] > 0) g.append(s('line', {x1: X(i) - inner / 2 - 1, x2: X(i) + inner / 2 + 1, y1: Y(mark.v[i]), y2: Y(mark.v[i]), stroke: INK, 'stroke-width': 2}));
      if (top && top[i]) g.append(s('text', {x: X(i), y: 14, 'text-anchor': 'middle', 'font-size': nar && xs.length > 14 ? 9 : 11, fill: top[i][1], 'font-weight': 700}, top[i][0]));
      const ev = xs.length > 14 ? (nar ? 7 : 2) : 1;
      if (i % ev === 0) g.append(s('text', {x: X(i), y: H - (foot ? 20 : 6), 'text-anchor': 'middle', 'font-size': 10, fill: MUTE}, x));
      if (foot && foot[i]) g.append(s('text', {x: X(i), y: H - 6, 'text-anchor': 'middle', 'font-size': 9, fill: MUTE}, foot[i]));
    });
    box.append(g);
    tooltip(box, g, xs.length, X, W, (i) => [h('b', xs[i]), ...(mark ? [h('div', h('i.dash'), `${mark.name}　${ok(mark.v[i]) ? fmt(mark.v[i]) : '—'}`)] : []), ...series.map((q) => h('div', dot(typeof q.color === 'function' ? q.color(q.v[i]) : q.color), `${q.name}　${ok(q.v[i]) ? fmt(q.v[i]) : '—'}`)), ...(extra ? extra(i).map((t) => h('div.muted', t)) : [])],
      (i) => { if (i == null) hl.setAttribute('visibility', 'hidden'); else { hl.setAttribute('x', X(i) - bw / 2); hl.setAttribute('visibility', 'visible'); } });
  }
  /** 品切れ時刻の点。塗り＝そのまま閉店、白抜き＝後で補充 */
  function times(box, {xs, pts, color, title}) {
    const W = Math.max(280, box.clientWidth || 600), nar = W < 560, H = 170, L = 38, R = 6, T = 8, B = 22; box._w = box.clientWidth;
    const bw = (W - L - R) / xs.length, X = (i) => L + bw * (i + 0.5), Y = (m) => T + (H - T - B) * m / 1440;
    const g = s('svg', {viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title});
    [0, 6, 12, 18, 24].forEach((t) => { g.append(s('line', {x1: L, x2: W - R, y1: Y(t * 60), y2: Y(t * 60), stroke: GRID})); g.append(s('text', {x: L - 5, y: Y(t * 60) + 4, 'text-anchor': 'end', 'font-size': 10, fill: MUTE}, t + '時')); });
    xs.forEach((x, i) => { if (i % (nar ? 7 : 2) === 0) g.append(s('text', {x: X(i), y: H - 5, 'text-anchor': 'middle', 'font-size': 10, fill: MUTE}, x)); });
    pts.forEach((p) => g.append(s('circle', {cx: X(p.i), cy: Y(p.t), r: 4.5, fill: p.out ? color : '#fff', stroke: color, 'stroke-width': 2})));
    box.append(g);
    const by = new Map(pts.map((p) => [p.i, p]));
    tooltip(box, g, xs.length, X, W, (i) => { const p = by.get(i); return [h('b', xs[i]), h('div', p ? `${f.hm(p.t)} に品切れ（${p.out ? 'そのまま閉店' : '後で補充'}）` : '品切れなし')]; }, () => {});
  }
  /** KPI 用の小さな推移線 */
  function spark(v, color) {
    const a = v.filter(ok); if (a.length < 2) return null;
    const lo = Math.min(...a), hi = Math.max(...a), W = 100, H = 26, X = (i) => 3 + i * (W - 6) / (v.length - 1), Y = (y) => 3 + (H - 6) * (1 - (y - lo) / ((hi - lo) || 1));
    let d = '', pen = false; v.forEach((y, i) => { if (!ok(y)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(y).toFixed(1)}`; pen = true; });
    const g = s('svg', {viewBox: `0 0 ${W} ${H}`, class: 'spark', preserveAspectRatio: 'none', 'aria-hidden': 'true'}); g.append(s('path', {d, fill: 'none', stroke: color || '#64748b', 'stroke-width': 1.8, 'vector-effect': 'non-scaling-stroke'})); return g;
  }
  /** 横棒の順位表 */
  const rank = (rows, fmt, color, on) => { const mx = Math.max(1, ...rows.map((r) => r.v || 0)); return h('div.rank', rows.map((r) => h(on ? 'button' : 'div', {class: 'rk', type: on ? 'button' : null, onclick: on ? () => on(r) : null}, h('span.lb', r.name), h('span.tr', h('i', {style: `width:${Math.max(0, 100 * (r.v || 0) / mx).toFixed(1)}%;background:${r.color || color}`})), h('span.vl', fmt(r.v, r))))); };
  let toastT; const toast = (t) => { const e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { e.hidden = true; }, 2600); };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); } catch (e) { const a = h('textarea', {style: 'position:fixed;opacity:0'}); a.value = text; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); }
    toast('コピーしました');
  }
  const store = {get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }};
  window.AICO_UI = {f, $, h, add, put, btn, chips, select, sec, kv, table, lazy, line, bars, times, spark, rank, dot, toast, copy, store, ok};
})();
