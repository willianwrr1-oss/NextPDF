'use strict';
/* ===== Itens sobre as páginas: desenho, seleção, edição, ferramentas ===== */
const DRAW = new Set(['pen', 'rect', 'ellipse', 'line', 'arrow', 'white']);
const MARKUP = new Set(['hl', 'ul', 'st']);
const BOX = new Set(['text', 'img', 'rect', 'ellipse']);

function applyToolClass() {
  pagesEl.className = (S.night ? 'night ' : '') + (S.tool ? 't-' + S.tool + ' ' : '') + (DRAW.has(S.tool) ? 'drawing' : '');
}
function setTool(t) {
  S.tool = (S.tool === t) ? null : t;
  window.getSelection().removeAllRanges();
  if (S.tool) deselect();
  applyToolClass(); updateToolUi(); updateCtx();
}

/* ===== Numeração, cabeçalho e marca d'água (pré-visualização) ===== */
function numText(fmt, n, N) {
  return { none: '', n: String(n), pn: `Página ${n}`, pnN: `Página ${n} de ${N}`, nN: `${n} / ${N}` }[fmt] || '';
}
function decorBoxes(pg, ctx) {
  const i = ctx ? ctx.i : S.pages.indexOf(pg), N = ctx ? ctx.N : S.pages.length, f = S.hf, s = f.size, hh = s * 1.4, out = [];
  const mk = (text, y, align) => { if (text) out.push({ text, x: 36, y, w: pg.bw - 72, h: hh, align, size: s }); };
  mk(f.header, 20, f.hAlign);
  const nTxt = numText(f.num, i + 1, N), yF = pg.bh - 20 - hh;
  mk(f.footer, (nTxt && f.nPos === f.fAlign) ? yF - hh : yF, f.fAlign);
  mk(nTxt, yF, f.nPos);
  return out;
}
function decorate(pg, ov) {
  const [vw, vh] = viewDims(pg);
  if (S.wm && S.wm.text) {
    const w = h('div', { class: 'wmk' }, h('span', { style: { transform: 'rotate(-45deg)', fontSize: S.wm.size + 'px', color: S.wm.color, opacity: S.wm.opacity, fontFamily: FONTS.Helvetica.css } }, S.wm.text));
    w.style.width = vw + 'px'; w.style.height = vh + 'px'; ov.append(w);
  }
  for (const b of decorBoxes(pg)) {
    const e = h('div', { class: 'dec' }); e.textContent = b.text;
    Object.assign(e.style, { fontSize: b.size + 'px', textAlign: b.align, fontFamily: FONTS.Helvetica.css, lineHeight: 1.4 });
    placeBox(pg, b, e); ov.append(e);
  }
}

/* ===== Desenho dos itens ===== */
function placeBox(pg, it, e) {
  const [cx, cy] = b2v(pg, it.x + it.w / 2, it.y + it.h / 2);
  Object.assign(e.style, { position: 'absolute', width: it.w + 'px', height: it.h + 'px', left: (cx - it.w / 2) + 'px', top: (cy - it.h / 2) + 'px', transform: `rotate(${pg.u}deg)` });
}
function strokesOf(it) {
  if (it.t === 'ink') return it.paths;
  if (it.t === 'line') return [[[it.x1, it.y1], [it.x2, it.y2]]];
  if (it.t === 'arrow') {
    const a = Math.atan2(it.y2 - it.y1, it.x2 - it.x1), L = Math.max(10, it.lw * 4.5), sp = Math.PI / 7;
    return [[[it.x1, it.y1], [it.x2, it.y2]],
      [[it.x2 - L * Math.cos(a - sp), it.y2 - L * Math.sin(a - sp)], [it.x2, it.y2], [it.x2 - L * Math.cos(a + sp), it.y2 - L * Math.sin(a + sp)]]];
  }
  return [];
}
function pathD(pg, pts, smooth) {
  const p = pts.map(([x, y]) => b2v(pg, x, y)); const f = n => n.toFixed(1);
  if (p.length === 1) return `M${f(p[0][0])} ${f(p[0][1])} l0.01 0`;
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  if (!smooth || p.length < 3) { for (let i = 1; i < p.length; i++) d += ` L${f(p[i][0])} ${f(p[i][1])}`; return d; }
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2;
    d += ` Q${f(p[i][0])} ${f(p[i][1])} ${f(mx)} ${f(my)}`;
  }
  const l = p[p.length - 1]; return d + ` L${f(l[0])} ${f(l[1])}`;
}
function svgEl(tag, attrs) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }

function drawItem(pg, it) {
  let e;
  if (it.t === 'text') {
    e = h('div', { class: 'it text' });
    const tx = h('div', { class: 'tx' }); tx.textContent = it.lines.join('\n');
    Object.assign(tx.style, { fontSize: it.s + 'px', fontFamily: FONTS[it.f || 'Helvetica'].css, color: it.c, fontWeight: it.b ? 700 : 400, fontStyle: it.i ? 'italic' : 'normal', textAlign: it.al || 'left' });
    e.append(tx); e.style.background = it.bg || 'transparent'; placeBox(pg, it, e);
  } else if (it.t === 'img') {
    e = h('div', { class: 'it img' }, h('img', { src: S.assets[it.a], draggable: false, alt: '' })); placeBox(pg, it, e);
    if (it.o != null) e.style.opacity = it.o;
  } else if (it.t === 'rect' || it.t === 'ellipse') {
    e = h('div', { class: 'it shape' }); placeBox(pg, it, e);
    e.style.border = it.lw && it.c ? `${it.lw}px solid ${it.c}` : '0';
    if (it.fill) e.style.background = it.fill;
    if (it.t === 'ellipse') e.style.borderRadius = '50%';
  } else if (it.t === 'hl') {
    e = h('div', { class: 'it hlw' });
    for (const r of it.rects) {
      const c = h('div', { class: 'it hlr' });
      placeBox(pg, r, c);
      c.addEventListener('pointerdown', ev => itemDown(ev, pg, it));
      e.append(c);
    }
  } else {
    const [vw, vh] = viewDims(pg);
    e = svgEl('svg', { class: 'it svg', width: vw, height: vh, viewBox: `0 0 ${vw} ${vh}` });
    e.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none;transform:none';
    for (const st of strokesOf(it)) {
      const d = pathD(pg, st, it.t === 'ink' && !it.sharp);
      e.append(svgEl('path', { d, fill: 'none', stroke: it.c, 'stroke-width': it.lw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      const hit = svgEl('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(it.lw, 18), 'stroke-linecap': 'round', class: 'hitp' });
      hit.style.pointerEvents = 'stroke'; hit.style.touchAction = 'none';
      hit.addEventListener('pointerdown', ev => itemDown(ev, pg, it));
      e.append(hit);
    }
  }
  e.dataset.id = it.id;
  if (it.t !== 'hl' && it.t !== 'ink' && it.t !== 'line' && it.t !== 'arrow') e.addEventListener('pointerdown', ev => itemDown(ev, pg, it));
  return e;
}
/* destaques ficam numa camada abaixo do texto, sem transform, para o "multiplicar" funcionar */
function renderHlLayer(pg) {
  const d = pageEl(pg); if (!d) return;
  const hg = $('.hlg', d); hg.textContent = ''; const [vw, vh] = viewDims(pg);
  for (const it of pg.items) {
    if (it.t !== 'hl') continue;
    for (const r of it.rects) {
      let b = r;
      if (it.k === 'ul') b = { x: r.x, y: r.y + r.h - 2, w: r.w, h: 1.6 };
      else if (it.k === 'st') b = { x: r.x, y: r.y + r.h * .54 - .8, w: r.w, h: 1.6 };
      const [ax, ay] = b2v(pg, b.x, b.y), [bx, by] = b2v(pg, b.x + b.w, b.y + b.h), v = normRect(ax, ay, bx, by);
      const e = h('i', { class: it.k === 'hl' ? 'm' : '' });
      Object.assign(e.style, { left: v.x / vw * 100 + '%', top: v.y / vh * 100 + '%', width: v.w / vw * 100 + '%', height: v.h / vh * 100 + '%', background: it.c });
      hg.append(e);
    }
  }
}
function renderOverlay(pg) {
  const d = pageEl(pg); if (!d) return;
  const ov = $('.ov', d); ov.textContent = '';
  decorate(pg, ov);
  for (const it of pg.items) ov.append(drawItem(pg, it));
  renderHlLayer(pg); markSelected();
}
function rebuildItem(pg, it) {
  const d = pageEl(pg); if (!d) return;
  const old = $$(`[data-id="${it.id}"]`, d)[0]; const n = drawItem(pg, it);
  if (old) old.replaceWith(n); else $('.ov', d).append(n);
  if (it.t === 'hl') renderHlLayer(pg);
  markSelected();
}

/* ===== Seleção ===== */
function getSel() {
  if (!S.sel) return null; const pg = pageByUid(S.sel.uid); if (!pg) return null;
  const it = pg.items.find(i => i.id === S.sel.id); return it ? { pg, it } : null;
}
function selectItem(pg, it) { S.sel = { uid: pg.uid, id: it.id }; markSelected(); updateCtx(); }
function deselect() { if (!S.sel) return; S.sel = null; markSelected(); updateCtx(); }
function markSelected() {
  $$('.it.sel').forEach(e => e.classList.remove('sel'));
  $$('.hd,.selb,.hdc').forEach(e => e.remove());
  const s = getSel(); if (!s) return;
  const { pg, it } = s, d = pageEl(pg); if (!d) return;
  const root = $$(`[data-id="${it.id}"]`, d)[0]; if (!root) return;
  if (BOX.has(it.t)) {
    root.classList.add('sel');
    root.append(h('span', { class: 'hd br', onpointerdown: ev => itemDown(ev, pg, it, 'resize') }));
  } else if (it.t === 'hl') {
    $$('.hlr', root).forEach(c => c.classList.add('sel'));
  } else {
    const pts = strokesOf(it).flat().map(([x, y]) => b2v(pg, x, y));
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), m = it.lw / 2 + 6;
    root.append(svgEl('rect', { class: 'selb', x: Math.min(...xs) - m, y: Math.min(...ys) - m, width: Math.max(...xs) - Math.min(...xs) + 2 * m, height: Math.max(...ys) - Math.min(...ys) + 2 * m, fill: 'none', stroke: '#2563eb', 'stroke-width': 1.5, 'stroke-dasharray': '4 3' }));
    if (it.t === 'line' || it.t === 'arrow') {
      [['p1', it.x1, it.y1], ['p2', it.x2, it.y2]].forEach(([mode, x, y]) => {
        const [vx, vy] = b2v(pg, x, y);
        const c = svgEl('circle', { class: 'hdc', cx: vx, cy: vy, r: 9 });
        c.addEventListener('pointerdown', ev => itemDown(ev, pg, it, mode)); root.append(c);
      });
    }
  }
}

/* ===== Arrastar / redimensionar ===== */
function applyDrag(it, o, mode, bx, by) {
  if (mode === 'move') {
    if (BOX.has(it.t)) { it.x = o.x + bx; it.y = o.y + by; }
    else if (it.t === 'ink') it.paths = o.paths.map(p => p.map(([x, y]) => [x + bx, y + by]));
    else { it.x1 = o.x1 + bx; it.y1 = o.y1 + by; it.x2 = o.x2 + bx; it.y2 = o.y2 + by; }
  } else if (mode === 'resize') {
    if (it.t === 'text') { it.nw = false; it.w = Math.max(30, o.w + bx); layoutText(it); }
    else if (it.t === 'img') { it.w = Math.max(24, o.w + bx); it.h = it.w * o.h / o.w; }
    else { it.w = Math.max(6, o.w + bx); it.h = Math.max(6, o.h + by); }
  } else if (mode === 'p1') { it.x1 = o.x1 + bx; it.y1 = o.y1 + by; }
  else if (mode === 'p2') { it.x2 = o.x2 + bx; it.y2 = o.y2 + by; }
}
function itemDown(ev, pg, it, mode = 'move') {
  if (DRAW.has(S.tool)) return;
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  ev.stopPropagation(); ev.preventDefault();
  const was = S.sel && S.sel.id === it.id;
  if (!was) selectItem(pg, it);
  if (it.t === 'hl') return;
  const sx = ev.clientX, sy = ev.clientY, orig = JSON.parse(JSON.stringify(it)), pre = snap(); let moved = false;
  try { pagesEl.setPointerCapture(ev.pointerId); } catch (e) { }
  const mv = e2 => {
    if (e2.pointerId !== ev.pointerId) return;
    const dx = (e2.clientX - sx) / S.zoom, dy = (e2.clientY - sy) / S.zoom;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true; const [bx, by] = v2bVec(pg, dx, dy);
    applyDrag(it, orig, mode, bx, by); rebuildItem(pg, it);
  };
  const up = e2 => {
    if (e2.pointerId !== ev.pointerId) return;
    pagesEl.removeEventListener('pointermove', mv); pagesEl.removeEventListener('pointerup', up); pagesEl.removeEventListener('pointercancel', up);
    try { pagesEl.releasePointerCapture(ev.pointerId); } catch (e) { }
    if (moved) { pushUndo(pre); updateCtx(); }
    else if (was && it.t === 'text' && mode === 'move') openTextEditor(pg, it);
  };
  pagesEl.addEventListener('pointermove', mv); pagesEl.addEventListener('pointerup', up); pagesEl.addEventListener('pointercancel', up);
}

/* ===== Criar itens desenhando ===== */
function ptOf(e, d, pg) {
  const r = $('.ov', d).getBoundingClientRect();
  return v2b(pg, (e.clientX - r.left) / S.zoom, (e.clientY - r.top) / S.zoom);
}
function startDraw(e, d) {
  const pg = pageByUid(d.dataset.uid), ov = $('.ov', d);
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  try { pagesEl.setPointerCapture(e.pointerId); } catch (er) { }
  const tool = S.tool, p0 = ptOf(e, d, pg); let cur = p0; const pts = [p0]; let tmp = null;
  const mk = () => {
    if (tool === 'pen') return { id: uid(), t: 'ink', paths: [pts.slice()], c: S.color, lw: S.lw };
    if (tool === 'line' || tool === 'arrow') return { id: uid(), t: tool, x1: p0[0], y1: p0[1], x2: cur[0], y2: cur[1], c: S.color, lw: S.lw };
    const r = normRect(p0[0], p0[1], cur[0], cur[1]);
    if (tool === 'white') return { id: uid(), t: 'rect', ...r, c: null, lw: 0, fill: '#ffffff', cover: true };
    return { id: uid(), t: tool, ...r, c: S.color, lw: S.lw, fill: null };
  };
  const render = () => { const it = mk(); const el = drawItem(pg, it); el.style.opacity = .85; el.classList.add('tmp'); if (tmp) tmp.replaceWith(el); else ov.append(el); tmp = el; return it; };
  const mv = e2 => {
    if (e2.pointerId !== e.pointerId) return;
    cur = ptOf(e2, d, pg);
    if (tool === 'pen') { const l = pts[pts.length - 1]; if (Math.hypot(cur[0] - l[0], cur[1] - l[1]) > 1.2) pts.push(cur); }
    render();
  };
  const up = e2 => {
    if (e2.pointerId !== e.pointerId) return;
    pagesEl.removeEventListener('pointermove', mv); pagesEl.removeEventListener('pointerup', up); pagesEl.removeEventListener('pointercancel', up);
    try { pagesEl.releasePointerCapture(e.pointerId); } catch (er) { }
    const it = mk(); if (tmp) tmp.remove();
    const tiny = tool === 'pen' ? false : (BOX.has(it.t) ? (it.w < 5 && it.h < 5) : Math.hypot(it.x2 - it.x1, it.y2 - it.y1) < 5);
    if (tiny || e2.type === 'pointercancel') return;
    const pre = snap(); pg.items.push(it); pushUndo(pre); renderOverlay(pg);
    if (tool !== 'pen') { setTool(null); selectItem(pg, it); }
  };
  pagesEl.addEventListener('pointermove', mv); pagesEl.addEventListener('pointerup', up); pagesEl.addEventListener('pointercancel', up);
}

/* ===== Toques simples (texto, editar texto, desmarcar) ===== */
let tapState = null;
pagesEl.addEventListener('pointerdown', e => {
  if (e.target.closest('.it,.hd,.hdc,.f,.hitp')) return;
  const d = e.target.closest('.pg'); if (!d) return;
  if (DRAW.has(S.tool)) { startDraw(e, d); return; }
  tapState = { x: e.clientX, y: e.clientY, t: Date.now(), d, target: e.target, id: e.pointerId };
});
pagesEl.addEventListener('pointerup', e => {
  if (!tapState || tapState.id !== e.pointerId) return;
  const ts = tapState; tapState = null;
  if (Math.hypot(e.clientX - ts.x, e.clientY - ts.y) > 8 || Date.now() - ts.t > 700) return;
  const selTxt = window.getSelection().toString().trim();
  if (selTxt && MARKUP.has(S.tool)) return;
  const pg = pageByUid(ts.d.dataset.uid); if (!pg) return;
  if (S.tool === 'text') { addTextAt(pg, ts.d, e); return; }
  if (S.tool === 'edittext') { const sp = ts.target.closest && ts.target.closest('.tl span'); if (sp) editSpan(sp, ts.d); else deselect(); return; }
  deselect();
});
pagesEl.addEventListener('pointercancel', () => { tapState = null; });

/* ===== Adicionar / editar texto ===== */
function newText(over) {
  return layoutText({ id: uid(), t: 'text', x: 0, y: 0, w: 200, h: 20, text: 'Texto', s: S.fs, f: 'Helvetica', c: S.textColor || '#111111', bg: null, b: false, i: false, al: 'left', ...over });
}
function addTextAt(pg, d, e) {
  const [x, y] = ptOf(e, d, pg);
  const it = newText({ x: clamp(x, 4, pg.bw - 60), y: clamp(y - 8, 4, pg.bh - 30), text: '' });
  const pre = snap(); pg.items.push(it); renderOverlay(pg); selectItem(pg, it);
  setTool(null);
  openTextEditor(pg, it, { pre, isNew: true });
}
function openTextEditor(pg, it, { pre = snap(), isNew = false, unchangedRemoves = false } = {}) {
  const orig = it.text; let changed = false, removed = false;
  const upd = () => { layoutText(it); rebuildItem(pg, it); changed = true; };
  openSheet(isNew && !it.edit ? 'Novo texto' : 'Editar texto', (b, close, api) => {
    const ta = h('textarea', { placeholder: 'Digite o texto…' }); ta.value = it.text;
    const warn = h('div', { class: 'warn', hidden: true }, 'Emojis e alguns símbolos não existem na fonte padrão do PDF e serão trocados por “?”.');
    ta.addEventListener('input', () => { it.text = ta.value; warn.hidden = [...ta.value].every(c => c === '\n' || inWinAnsi(c)); upd(); });
    b.append(h('label', { class: 'fld' }, h('span', {}, 'Texto'), ta), warn);

    const fsel = h('select', {}, ...Object.keys(FONTS).map(k => h('option', { value: k }, { Helvetica: 'Sans (Helvetica)', Times: 'Serifa (Times)', Courier: 'Mono (Courier)' }[k])));
    fsel.value = it.f; fsel.onchange = () => { it.f = fsel.value; upd(); };
    const fs = h('input', { type: 'number', min: 4, max: 200, value: Math.round(it.s * 10) / 10 }); fs.oninput = () => { it.s = clamp(+fs.value || 12, 4, 200); upd(); };
    b.append(h('div', { class: 'row' }, h('label', { class: 'fld', style: { flex: 1 } }, h('span', {}, 'Fonte'), fsel), h('label', { class: 'fld', style: { width: '92px' } }, h('span', {}, 'Tamanho'), fs)));

    const mkT = (lab, key, style) => { const bt = h('button', { class: 'chip' + (it[key] ? ' on' : ''), style, onclick: () => { it[key] = !it[key]; bt.classList.toggle('on', it[key]); upd(); } }, lab); return bt; };
    const al = ['left', 'center', 'right'].map(a => { const bt = h('button', { class: 'chip' + ((it.al || 'left') === a ? ' on' : ''), onclick: () => { it.al = a; al.forEach(x => x.classList.remove('on')); bt.classList.add('on'); upd(); } }, { left: 'Esq.', center: 'Centro', right: 'Dir.' }[a]); return bt; });
    b.append(h('div', { class: 'row', style: { marginBottom: '14px', flexWrap: 'wrap' } }, mkT('N', 'b', { fontWeight: 800 }), mkT('I', 'i', { fontStyle: 'italic' }), ...al));

    b.append(h('div', { class: 'fld' }, h('span', {}, 'Cor do texto')));
    const colors = h('div', { class: 'colors', style: { marginBottom: '14px' } });
    const drawC = () => { colors.textContent = ''; PALETTE.forEach(c => colors.append(h('button', { class: 'swatch' + (c.toLowerCase() === it.c.toLowerCase() ? ' on' : ''), style: { background: c }, onclick: () => { it.c = c; S.textColor = c; drawC(); upd(); } })));
      const ci = h('input', { type: 'color', value: it.c, style: { width: '30px', height: '30px', border: 0, padding: 0, background: 'none' } }); ci.oninput = () => { it.c = ci.value; S.textColor = ci.value; upd(); }; colors.append(ci); };
    drawC(); b.append(colors);

    b.append(h('div', { class: 'fld' }, h('span', {}, 'Fundo')));
    const bgs = [['Nenhum', null], ['Branco', '#ffffff'], ['Amarelo', '#fff3a3']];
    const bgr = h('div', { class: 'row' });
    bgs.forEach(([lab, v]) => { const bt = h('button', { class: 'chip' + ((it.bg || null) === v ? ' on' : ''), onclick: () => { it.bg = v; $$('.chip', bgr).forEach(x => x.classList.remove('on')); bt.classList.add('on'); upd(); } }, lab); bgr.append(bt); });
    b.append(bgr);
    if (it.edit) b.append(h('p', { class: 'hint' }, 'Este texto cobre o original com um fundo. Para um resultado fiel, ajuste fonte, tamanho e cor.'));
    sheetFooter(api,
      h('button', { class: 'btn danger', onclick: () => { removed = true; close(); } }, 'Excluir'),
      h('button', { class: 'btn primary', onclick: close }, 'Concluir'));
    setTimeout(() => ta.focus(), 80);
  }, {
    sticky: true,
    onclose: () => {
      const empty = !it.text.trim();
      const untouched = unchangedRemoves && it.text === orig && !changed;
      if (removed || empty || untouched) {
        pg.items = pg.items.filter(x => x !== it); S.sel = null; renderOverlay(pg);
        if (!isNew) pushUndo(pre);
      } else if (changed || isNew) pushUndo(pre);
      updateCtx();
    }
  });
}

/* ===== Editar texto existente do PDF ===== */
function sampleColors(d, pg, box) {
  try {
    const cv = $('canvas', d); if (cv.width < 4) return null;
    const [vw] = viewDims(pg), k = cv.width / vw;
    const [ax, ay] = b2v(pg, box.x, box.y), [bx, by] = b2v(pg, box.x + box.w, box.y + box.h);
    const r = normRect(ax, ay, bx, by);
    const x0 = clamp(Math.floor((r.x - 3) * k), 0, cv.width - 1), y0 = clamp(Math.floor(r.y * k), 0, cv.height - 1);
    const w = clamp(Math.ceil((r.w + 6) * k), 1, cv.width - x0), hgt = clamp(Math.ceil(r.h * k), 1, cv.height - y0);
    if (w * hgt > 600000) return null;
    const data = cv.getContext('2d').getImageData(x0, y0, w, hgt).data;
    const px = (x, y) => { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    const bg = px(0, Math.floor(hgt / 2)); let best = bg, bd = -1;
    for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) { const c = px(x, y); const dist = Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]); if (dist > bd) { bd = dist; best = c; } }
    const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
    return { bg: hex(bg), fg: bd > 120 ? hex(best) : '#000000' };
  } catch (e) { return null; }
}
function editSpan(sp, d) {
  const pg = pageByUid(d.dataset.uid), k = d._tdivs ? d._tdivs.indexOf(sp) : -1;
  const item = k >= 0 && d._titems[k];
  if (!item || !item.str.trim()) return toast('Não há texto editável aqui.');
  const vpb = d._vpb; const tr = pdfjsLib.Util.transform(vpb.transform, item.transform);
  if (Math.abs(Math.atan2(tr[1], tr[0])) > .05) return toast('Texto girado ainda não pode ser editado.');
  const s = Math.hypot(tr[2], tr[3]), w = item.width * vpb.scale;
  const fam = (d._tstyles && d._tstyles[item.fontName] && d._tstyles[item.fontName].fontFamily) || '';
  const f = /mono/i.test(fam) ? 'Courier' : /(^|\W)serif/i.test(fam) && !/sans/i.test(fam) ? 'Times' : 'Helvetica';
  const it = newText({ x: tr[4] - PAD, w: w + PAD * 2, text: item.str, s: +s.toFixed(1), f, c: '#000000', bg: '#ffffff', nw: true, minw: w + PAD * 2, edit: true });
  it.maxw = Math.max(it.w, pg.bw - it.x - 8);
  it.y = tr[5] - baselineOffset(it);
  const col = sampleColors(d, pg, { x: it.x, y: it.y, w: it.w, h: it.h });
  if (col) { it.bg = col.bg; it.c = col.fg; }
  const pre = snap(); pg.items.push(it); renderOverlay(pg); selectItem(pg, it);
  openTextEditor(pg, it, { pre, isNew: true, unchangedRemoves: true });
}

/* ===== Destaque / sublinhado / tachado ===== */
function applyMarkup() {
  const sel = window.getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
  const rects = [...sel.getRangeAt(0).getClientRects()].filter(r => r.width > 2 && r.height > 2);
  const kind = S.tool; if (!MARKUP.has(kind)) return;
  const pre = snap(); let n = 0;
  for (const d of $$('.pg', pagesEl)) {
    const pg = pageByUid(d.dataset.uid), r0 = $('.ov', d).getBoundingClientRect();
    let mine = rects.filter(r => r.left >= r0.left - 2 && r.right <= r0.right + 2 && r.top >= r0.top - 2 && r.bottom <= r0.bottom + 2 && r.height / S.zoom < 90);
    // remove duplicados (caixa do span + caixa do texto)
    mine = mine.filter((r, i) => !mine.some((o, j) => j < i && Math.abs(o.left - r.left) < 1.5 && Math.abs(o.top - r.top) < 1.5 && Math.abs(o.width - r.width) < 2));
    if (!mine.length) continue;
    const out = mine.map(r => {
      const [ax, ay] = v2b(pg, (r.left - r0.left) / S.zoom, (r.top - r0.top) / S.zoom), [bx, by] = v2b(pg, (r.right - r0.left) / S.zoom, (r.bottom - r0.top) / S.zoom);
      return normRect(ax, ay, bx, by);
    });
    pg.items.push({ id: uid(), t: 'hl', k: kind, c: kind === 'hl' ? S.hlColor : S.color, rects: out }); n++;
    renderOverlay(pg);
  }
  sel.removeAllRanges();
  if (n) pushUndo(pre); else toast('Selecione um trecho de texto primeiro.');
  updateCtx();
}
document.addEventListener('selectionchange', () => { if (MARKUP.has(S.tool)) { clearTimeout(applyMarkup._t); applyMarkup._t = setTimeout(updateCtx, 120); } });
pagesEl.addEventListener('pointerup', e => {
  if (MARKUP.has(S.tool) && e.pointerType === 'mouse') setTimeout(() => { if (window.getSelection().toString().trim()) applyMarkup(); }, 30);
});

/* ===== Barra de contexto ===== */
function cbtn(icon, label, fn, cls = '') { return h('button', { class: cls, onclick: fn, 'aria-label': label }, ic(icon), label ? h('span', {}, label) : null); }
const FS_STEPS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80];
function modifySel(fn) { const s = getSel(); if (!s) return; const pre = snap(); fn(s.it, s.pg); pushUndo(pre); rebuildItem(s.pg, s.it); updateCtx(); }
function scaleSel(k) {
  modifySel((it, pg) => {
    if (BOX.has(it.t)) {
      const cx = it.x + it.w / 2, cy = it.y + it.h / 2, w = clamp(it.w * k, 12, pg.bw * 1.5), r = w / it.w;
      it.h *= r; it.w = w; it.x = cx - it.w / 2; it.y = cy - it.h / 2;
      if (it.t === 'text') { it.s = clamp(it.s * k, 4, 200); layoutText(it); }
    } else {
      const pts = it.t === 'ink' ? it.paths.flat() : [[it.x1, it.y1], [it.x2, it.y2]];
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const f = ([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k];
      if (it.t === 'ink') it.paths = it.paths.map(p => p.map(f)); else { [it.x1, it.y1] = f([it.x1, it.y1]); [it.x2, it.y2] = f([it.x2, it.y2]); }
    }
  });
}
function dupSel() {
  const s = getSel(); if (!s) return; const pre = snap(); const c = JSON.parse(JSON.stringify(s.it)); c.id = uid();
  const o = 14;
  if (BOX.has(c.t)) { c.x += o; c.y += o; } else if (c.t === 'hl') c.rects.forEach(r => { r.x += o; r.y += o; });
  else if (c.t === 'ink') c.paths = c.paths.map(p => p.map(([x, y]) => [x + o, y + o])); else { c.x1 += o; c.y1 += o; c.x2 += o; c.y2 += o; }
  s.pg.items.push(c); pushUndo(pre); renderOverlay(s.pg); selectItem(s.pg, c);
}
function delSel() {
  const s = getSel(); if (!s) return; const pre = snap();
  s.pg.items = s.pg.items.filter(i => i !== s.it); pushUndo(pre); S.sel = null; renderOverlay(s.pg); updateCtx();
}
function updateCtx() {
  const c = $('#ctx'); c.textContent = '';
  const grp = h('div', { class: 'grp' });
  if (MARKUP.has(S.tool) && window.getSelection().toString().trim()) {
    grp.append(cbtn({ hl: 'highlighter', ul: 'underline', st: 'strikethrough' }[S.tool], { hl: 'Destacar seleção', ul: 'Sublinhar seleção', st: 'Riscar seleção' }[S.tool], applyMarkup, 'primary'));
  } else {
    const s = getSel();
    if (s) {
      const { it } = s;
      const colorBtn = () => { const b = h('button', { 'aria-label': 'Cor' }, h('span', { class: 'sw', style: { background: it.c || it.fill || '#000' } })); b.onclick = () => colorPop(b, it.c, v => modifySel(x => { x.c = v; }), it.t === 'hl' && it.k === 'hl' ? HL_PALETTE : PALETTE); return b; };
      if (it.t === 'text') {
        grp.append(cbtn('pencil', 'Editar', () => openTextEditor(s.pg, it)),
          h('button', { onclick: () => modifySel(x => { const i = FS_STEPS.findIndex(v => v >= x.s - .01); x.s = FS_STEPS[Math.max(0, (i < 0 ? FS_STEPS.length : i) - 1)]; layoutText(x); }) }, 'A−'),
          h('button', { onclick: () => modifySel(x => { const i = FS_STEPS.findIndex(v => v > x.s + .01); x.s = FS_STEPS[i < 0 ? FS_STEPS.length - 1 : i]; layoutText(x); }) }, 'A+'),
          colorBtn());
      } else if (it.t === 'img') {
        grp.append(h('button', { onclick: () => scaleSel(.87) }, ic('minimize-2'), 'Tam.'), h('button', { onclick: () => scaleSel(1.15) }, ic('maximize-2'), 'Tam.'),
          cbtn('droplet', 'Opacidade', () => modifySel(x => { x.o = (x.o == null || x.o <= .35) ? 1 : Math.max(.25, x.o - .25); })));
      } else if (it.t === 'rect' || it.t === 'ellipse') {
        if (!it.cover) grp.append(colorBtn(), cbtn('paint-bucket', 'Preencher', () => modifySel(x => { x.fill = x.fill ? null : (x.c || '#000') + '33'; })));
        else grp.append(cbtn('palette', 'Cor', () => modifySel(x => { x.fill = x.fill === '#ffffff' ? '#000000' : '#ffffff'; })));
        if (!it.cover) grp.append(h('button', { onclick: () => modifySel(x => { x.lw = Math.max(1, x.lw - 1); }) }, ic('minus')), h('button', { onclick: () => modifySel(x => { x.lw = Math.min(16, x.lw + 1); }) }, ic('plus')));
      } else if (it.t === 'hl') { grp.append(colorBtn()); }
      else { grp.append(colorBtn(), h('button', { onclick: () => scaleSel(.87) }, ic('minimize-2'), 'Tam.'), h('button', { onclick: () => scaleSel(1.15) }, ic('maximize-2'), 'Tam.'),
        h('button', { onclick: () => modifySel(x => { x.lw = Math.max(1, x.lw - 1); }) }, ic('minus'), 'Traço'), h('button', { onclick: () => modifySel(x => { x.lw = Math.min(20, x.lw + 1); }) }, ic('plus'), 'Traço')); }
      if (it.t !== 'hl') grp.append(cbtn('copy', '', dupSel));
      grp.append(cbtn('trash-2', '', delSel, 'danger'));
    }
  }
  if (!grp.children.length) { c.hidden = true; return; }
  c.append(grp); c.hidden = false; refreshIcons();
}
