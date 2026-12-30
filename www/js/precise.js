'use strict';
/* ===== Edição precisa: arrastar, redimensionar, girar, guias, medidas e edição do texto do PDF ===== */

/* ----- medidas ----- */
const UNITS = { mm: { k: 25.4 / 72, d: 1 }, cm: { k: 2.54 / 72, d: 2 }, pt: { k: 1, d: 1 } };
const unitOf = () => UNITS[CFG.unit] || UNITS.mm;
const toU = v => (v * unitOf().k).toFixed(unitOf().d);
const fmtU = v => toU(v).replace('.', ',');
const normDeg = a => { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a; };

/** Caixa que envolve o item na página (já contando o giro), em coordenadas base. */
function bboxOf(it) {
  let pts;
  if (BOX.has(it.t)) pts = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]].map(([a, b]) => localPt(it, a, b));
  else if (it.t === 'hl') pts = it.rects.flatMap(r => [[r.x, r.y], [r.x + r.w, r.y + r.h]]);
  else if (it.t === 'ink') pts = it.paths.flat();
  else pts = [[it.x1, it.y1], [it.x2, it.y2]];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** A mesma caixa como aparece na tela (página girada pelo usuário). */
function viewBox(pg, it) { const b = bboxOf(it), [ax, ay] = b2v(pg, b.x, b.y), [bx, by] = b2v(pg, b.x + b.w, b.y + b.h); return normRect(ax, ay, bx, by); }

/* ----- mover e redimensionar ----- */
function moveItem(it, o, bx, by) {
  if (BOX.has(it.t)) { it.x = o.x + bx; it.y = o.y + by; }
  else if (it.t === 'ink') it.paths = o.paths.map(p => p.map(([x, y]) => [x + bx, y + by]));
  else if (it.t === 'line' || it.t === 'arrow') { it.x1 = o.x1 + bx; it.y1 = o.y1 + by; it.x2 = o.x2 + bx; it.y2 = o.y2 + by; }
}
const HDIR = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
/** Alças de cada tipo; em itens pequenos na tela ficam só as essenciais, para não atrapalhar o toque. */
function handlesFor(it) {
  const w = it.w * S.zoom, hh = it.h * S.zoom;
  if (it.t === 'text') return w < 46 ? ['e', 'rot'] : ['w', 'e', 'se', 'rot'];
  if (Math.min(w, hh) < 34 && Math.max(w, hh) < 70) return ['se', 'rot'];
  if (it.t === 'img' && !it.free) return ['nw', 'ne', 'se', 'sw', 'rot'];
  const l = ['nw', 'ne', 'se', 'sw', 'rot'];
  if (hh >= 60) l.push('e', 'w'); if (w >= 60) l.push('n', 's');
  if (hh < 34) return ['e', 'w', 's', 'rot']; if (w < 34) return ['n', 's', 'e', 'rot'];
  return l;
}
/** Redimensiona pela alça k; (bx, by) é o deslocamento do dedo na página. O lado oposto não sai do lugar. */
function resizeItem(it, o, k, bx, by) {
  const [sx, sy] = HDIR[k], [dx, dy] = rotVec(bx, by, -(o.rot || 0));
  const text = o.t === 'text', fix = localPt(o, -sx / 2, text ? -.5 : -sy / 2);
  if (text) {
    if (k === 'se') {
      const r = clamp(1 + (dx * o.w + dy * o.h) / (o.w * o.w + o.h * o.h), 1 / o.s, 400 / o.s);
      it.s = Math.round(o.s * r * 10) / 10; const q = it.s / o.s; it.w = o.w * q; if (o.minw) it.minw = o.minw * q; if (o.maxw) it.maxw = o.maxw * q;
    } else { it.nw = false; it.w = Math.max(20, o.w + sx * dx); }
    layoutText(it);
  } else if (o.t === 'img' && !o.free) {
    const r = Math.max(8 / Math.min(o.w, o.h), 1 + (sx * dx * o.w + sy * dy * o.h) / (o.w * o.w + o.h * o.h));
    it.w = o.w * r; it.h = o.h * r;
  } else { it.w = Math.max(2, o.w + sx * dx); it.h = Math.max(2, o.h + sy * dy); }
  anchorAt(it, fix, -sx / 2, text ? -.5 : -sy / 2);
}
/** Reposiciona o item para que o ponto local (fx, fy) caia exatamente em P. */
function anchorAt(it, P, fx, fy) {
  const [dx, dy] = rotVec(fx * it.w, fy * it.h, it.rot);
  it.x = P[0] - dx - it.w / 2; it.y = P[1] - dy - it.h / 2;
}
/** Não deixa o item sumir para fora da página: sempre sobra uma parte tocável. */
function keepOnPage(pg, it) {
  const b = bboxOf(it), m = Math.min(16, Math.max(b.w, b.h) / 2);
  const dx = b.x > pg.bw - m ? pg.bw - m - b.x : b.x + b.w < m ? m - b.x - b.w : 0;
  const dy = b.y > pg.bh - m ? pg.bh - m - b.y : b.y + b.h < m ? m - b.y - b.h : 0;
  if (dx || dy) moveItem(it, JSON.parse(JSON.stringify(it)), dx, dy);
}

/* ----- guias de alinhamento ----- */
function makeSnapper(pg, skip) {
  const X = [0, pg.bw / 2, pg.bw], Y = [0, pg.bh / 2, pg.bh];
  if (CFG.snap) for (const it of pg.items) {
    if (it === skip || it.t === 'hl' || it.t === 'ink') continue;
    const b = bboxOf(it); X.push(b.x, b.x + b.w / 2, b.x + b.w); Y.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  const near = (list, vals, tol) => { let best = null; for (const v of vals) for (const t of list) { const d = t - v; if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t }; } return best; };
  const api = {
    lines: [],
    /** ajuste (dx, dy) para uma caixa em movimento */
    box(b) {
      api.lines = []; if (!CFG.snap) return [0, 0]; const tol = 6 / S.zoom;
      const x = near(X, [b.x, b.x + b.w / 2, b.x + b.w], tol), y = near(Y, [b.y, b.y + b.h / 2, b.y + b.h], tol);
      if (x) api.lines.push(['x', x.t]); if (y) api.lines.push(['y', y.t]);
      return [x ? x.d : 0, y ? y.d : 0];
    },
    /** ajusta um ponto; use = eixos que podem ser ajustados */
    point(p, useX = true, useY = true) {
      api.lines = []; if (!CFG.snap) return p; const tol = 6 / S.zoom;
      const x = useX && near(X, [p[0]], tol), y = useY && near(Y, [p[1]], tol);
      if (x) api.lines.push(['x', x.t]); if (y) api.lines.push(['y', y.t]);
      return [x ? x.t : p[0], y ? y.t : p[1]];
    }
  };
  return api;
}
/** Linha quase reta (até 3°) vira horizontal ou vertical exata. */
function snapAngle(a, b) {
  if (!CFG.snap) return b; const dx = b[0] - a[0], dy = b[1] - a[1], g = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
  if (g < 3 || g > 177) return [b[0], a[1]]; if (Math.abs(g - 90) < 3) return [a[0], b[1]]; return b;
}
function clearGuides() { $$('.gd').forEach(e => e.remove()); $('#measure').hidden = true; }
function showGuides(pg, lines) {
  $$('.gd').forEach(e => e.remove()); const d = pageEl(pg); if (!d) return; const ov = $('.ov', d);
  for (const [ax, v] of lines) {
    const [x0, y0] = ax === 'x' ? b2v(pg, v, 0) : b2v(pg, 0, v), [x1, y1] = ax === 'x' ? b2v(pg, v, pg.bh) : b2v(pg, pg.bw, v), t = 1 / S.zoom;
    const e = h('div', { class: 'gd' }), r = normRect(x0, y0, x1, y1);
    Object.assign(e.style, { left: r.x + 'px', top: r.y + 'px', width: Math.max(r.w, t) + 'px', height: Math.max(r.h, t) + 'px' }); ov.append(e);
  }
}
function showMeasure(pg, it, kind) {
  const m = $('#measure'); let t;
  if (kind === 'rot') t = Math.round(normDeg(it.rot || 0)) + '°';
  else if (kind === 'line') t = fmtU(Math.hypot(it.x2 - it.x1, it.y2 - it.y1)) + ' ' + CFG.unit;
  else if (kind === 'size') t = fmtU(it.w) + ' × ' + fmtU(it.h) + ' ' + CFG.unit + (it.t === 'text' ? ' · ' + String(it.s).replace('.', ',') + ' pt' : '');
  else { const b = viewBox(pg, it); t = 'X ' + fmtU(b.x) + '  Y ' + fmtU(b.y) + ' ' + CFG.unit; }
  m.textContent = t; m.hidden = false;
}

/* ----- gesto em andamento (um dedo). O segundo dedo cancela e vira pinça de zoom. ----- */
let gesture = null;
function cancelGesture() { const g = gesture; gesture = null; if (g) g.cancel(); }

function itemDown(ev, pg, it, mode = 'move') {
  if (DRAW.has(S.tool)) return;
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  ev.stopPropagation(); ev.preventDefault();
  if (gesture) return;
  const was = S.sel && S.sel.id === it.id;
  if (!was) selectItem(pg, it);
  if (it.t === 'hl') return;
  let sx = ev.clientX, sy = ev.clientY, moved = false;
  const orig = JSON.parse(JSON.stringify(it)), pre = snap(), z = S.zoom, snapper = makeSnapper(pg, it), tol = ev.pointerType === 'mouse' ? 2 : 6;
  let cx = 0, cy = 0, a0 = 0;
  if (mode === 'rot') {
    const r = pageEl(pg).querySelector('.ov').getBoundingClientRect(), [vx, vy] = b2v(pg, it.x + it.w / 2, it.y + it.h / 2);
    cx = r.left + vx * z; cy = r.top + vy * z; a0 = Math.atan2(sy - cy, sx - cx);
  }
  try { pagesEl.setPointerCapture(ev.pointerId); } catch (e) { }
  const mv = e2 => {
    if (e2.pointerId !== ev.pointerId) return;
    if (!moved) {
      if (Math.hypot(e2.clientX - sx, e2.clientY - sy) < tol) return;
      moved = true; if (mode !== 'rot') { sx = e2.clientX; sy = e2.clientY; }   // começa daqui: o item não dá salto
    }
    const [bx, by] = v2bVec(pg, (e2.clientX - sx) / z, (e2.clientY - sy) / z);
    snapper.lines = [];
    if (mode === 'move') {
      moveItem(it, orig, bx, by);
      const [ax, ay] = snapper.box(bboxOf(it)); if (ax || ay) moveItem(it, orig, bx + ax, by + ay);
      keepOnPage(pg, it); showMeasure(pg, it, 'pos');
    } else if (mode === 'rot') {
      let r = normDeg((orig.rot || 0) + (Math.atan2(e2.clientY - cy, e2.clientX - cx) - a0) * 180 / Math.PI);
      const q = Math.round(r / 45) * 45; if (Math.abs(r - q) < 4) r = q;
      it.rot = Math.round(normDeg(r) * 10) / 10; showMeasure(pg, it, 'rot');
    } else if (mode === 'p1' || mode === 'p2') {
      const o = mode === 'p1' ? [orig.x2, orig.y2] : [orig.x1, orig.y1], p = mode === 'p1' ? [orig.x1 + bx, orig.y1 + by] : [orig.x2 + bx, orig.y2 + by];
      const n = snapAngle(o, snapper.point(p)); if (mode === 'p1') [it.x1, it.y1] = n; else [it.x2, it.y2] = n;
      showMeasure(pg, it, 'line');
    } else {
      let dx = bx, dy = by; const [hx, hy] = HDIR[mode];
      if (!orig.rot && (BOX.has(it.t) && it.t !== 'text' && !(it.t === 'img' && !it.free))) {
        const p = [orig.x + (hx > 0 ? orig.w : 0) + bx, orig.y + (hy > 0 ? orig.h : 0) + by], q = snapper.point(p, !!hx, !!hy); dx += q[0] - p[0]; dy += q[1] - p[1];
      }
      resizeItem(it, orig, mode, dx, dy); showMeasure(pg, it, 'size');
    }
    rebuildItem(pg, it); showGuides(pg, snapper.lines);
  };
  const off = () => {
    pagesEl.removeEventListener('pointermove', mv); pagesEl.removeEventListener('pointerup', up); pagesEl.removeEventListener('pointercancel', cancel);
    try { pagesEl.releasePointerCapture(ev.pointerId); } catch (e) { }
    clearGuides(); gesture = null;
  };
  const up = e2 => {
    if (e2.pointerId !== ev.pointerId) return; off();
    if (moved) { pushUndo(pre); updateCtx(); }
    else if (was && it.t === 'text' && mode === 'move') openTextEditor(pg, it);
  };
  const revert = () => { off(); if (moved) { for (const k in it) delete it[k]; Object.assign(it, orig); rebuildItem(pg, it); } };
  const cancel = e2 => { if (e2.pointerId === ev.pointerId) revert(); };
  gesture = { cancel: revert };
  pagesEl.addEventListener('pointermove', mv); pagesEl.addEventListener('pointerup', up); pagesEl.addEventListener('pointercancel', cancel);
}

/* ----- painel Ajustar: valores exatos, setas, alinhamento e ordem ----- */
let preciseOpen = false, nudgeStep = .5, lastNudge = 0;
function togglePrecise() { preciseOpen = !preciseOpen; updateCtx(); const s = getSel(); if (preciseOpen && s) { revealItem(s.pg, s.it, $('#precise')); pagesEl.style.paddingBottom = ''; placeCtx(); } }
/** Desloca a seleção em pontos, na direção vista na tela. Toques seguidos contam como um só desfazer. */
function nudge(vx, vy) {
  const s = getSel(); if (!s || s.it.t === 'hl') return;
  const pre = snap(), [bx, by] = v2bVec(s.pg, vx, vy);
  moveItem(s.it, JSON.parse(JSON.stringify(s.it)), bx, by); keepOnPage(s.pg, s.it);
  if (Date.now() - lastNudge < 900 && S.undo.length) markDirty(); else pushUndo(pre);
  lastNudge = Date.now(); rebuildItem(s.pg, s.it); renderPrecise();
}
function setGeom(key, v) {
  const s = getSel(); if (!s || !isFinite(v)) return; const { pg, it } = s;
  if ((key === 'w' || key === 'h') && v <= 0) return renderPrecise();
  modifySel(() => {
    const o = JSON.parse(JSON.stringify(it)), b = viewBox(pg, it);
    if (key === 'x') moveItem(it, o, ...v2bVec(pg, v - b.x, 0));
    else if (key === 'y') moveItem(it, o, ...v2bVec(pg, 0, v - b.y));
    else if (key === 'rot') it.rot = Math.round(normDeg(v) * 10) / 10;
    else if (BOX.has(it.t)) {
      const fix = localPt(o, -.5, -.5);
      if (it.t === 'text') { if (key === 'w') { it.nw = false; it.w = v; layoutText(it); } else { it.s = Math.round(clamp(o.s * v / o.h, 1, 400) * 10) / 10; if (it.minw) it.minw *= it.s / o.s; layoutText(it); } }
      else if (it.t === 'img' && !it.free) { const k = v / o[key]; it.w = o.w * k; it.h = o.h * k; }
      else it[key] = v;
      anchorAt(it, fix, -.5, -.5);
    } else {   /* traço, linha, seta: estica a partir do canto superior esquerdo visto na tela */
      const side = pg.u % 180 ? (key === 'w' ? 'h' : 'w') : key, bb = bboxOf(o); if (bb[side] < .01) return;
      const k = v / bb[side], f = ([x, y]) => side === 'w' ? [bb.x + (x - bb.x) * k, y] : [x, bb.y + (y - bb.y) * k];
      if (it.t === 'ink') it.paths = o.paths.map(p => p.map(f)); else { [it.x1, it.y1] = f([o.x1, o.y1]); [it.x2, it.y2] = f([o.x2, o.y2]); }
      const n = viewBox(pg, it); moveItem(it, JSON.parse(JSON.stringify(it)), ...v2bVec(pg, b.x - n.x, b.y - n.y));
    }
  });
}
function alignSel(ax, f) {   /* f: 0 início, .5 centro, 1 fim da página */
  const s = getSel(); if (!s) return; const [vw, vh] = viewDims(s.pg), b = viewBox(s.pg, s.it);
  setGeom(ax, ax === 'x' ? (vw - b.w) * f : (vh - b.h) * f);
}
function orderSel(front) {
  const s = getSel(); if (!s) return; const pre = snap(), l = s.pg.items.filter(i => i !== s.it);
  s.pg.items = front ? [...l, s.it] : [s.it, ...l]; pushUndo(pre); renderOverlay(s.pg); updateCtx();
}
function renderPrecise() {
  const box = $('#precise'); if (!box) return; const s = getSel();
  if (!s || s.it.t === 'hl') { box.hidden = true; if (!s) preciseOpen = false; return; }
  if (!preciseOpen) { box.hidden = true; return; }
  const { pg, it } = s, b = viewBox(pg, it), isBox = BOX.has(it.t), sc = box.scrollTop; box.textContent = ''; box.hidden = false;
  const num = (lab, key, val, suf) => { const i = h('input', { type: 'number', step: 'any', inputmode: 'decimal', 'aria-label': lab }); i.value = val;
    i.onchange = () => setGeom(key, key === 'rot' ? +i.value : +i.value / unitOf().k); i.onkeydown = e => { if (e.key === 'Enter') i.blur(); };
    return h('label', { class: 'pf' }, h('span', {}, lab), i, suf ? h('em', {}, suf) : null); };
  const w = isBox ? it.w : b.w, hh = isBox ? it.h : b.h;
  box.append(h('div', { class: 'prow fields' }, num('X', 'x', toU(b.x)), num('Y', 'y', toU(b.y)), num('Larg.', 'w', toU(w)), num('Alt.', 'h', toU(hh)), isBox ? num('Giro', 'rot', normDeg(it.rot || 0), '°') : null));
  const bt = (icon, lab, fn, on) => h('button', { class: 'pb' + (on ? ' on' : ''), 'aria-label': lab, title: lab, onclick: fn }, ic(icon));
  const hold = (icon, lab, vx, vy) => { const e = bt(icon, lab, null); let t = 0, r = 0; const go = () => nudge(vx * nudgeStep, vy * nudgeStep), stop = () => { clearTimeout(t); clearInterval(r); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); };
    e.addEventListener('pointerdown', q => { q.preventDefault(); go(); t = setTimeout(() => { r = setInterval(go, 70); }, 380); addEventListener('pointerup', stop); addEventListener('pointercancel', stop); });
    e.addEventListener('keydown', q => { if (q.key === 'Enter' || q.key === ' ') { q.preventDefault(); go(); } }); return e; };
  const steps = [[.5, 'Fino'], [2, 'Médio'], [10, 'Largo']];
  box.append(h('div', { class: 'prow' }, hold('arrow-left', 'Mover para a esquerda', -1, 0), hold('arrow-up', 'Mover para cima', 0, -1), hold('arrow-down', 'Mover para baixo', 0, 1), hold('arrow-right', 'Mover para a direita', 1, 0),
    ...steps.map(([v, l]) => h('button', { class: 'chip' + (nudgeStep === v ? ' on' : ''), onclick: () => { nudgeStep = v; renderPrecise(); } }, l))));
  box.append(h('div', { class: 'prow' }, bt('align-start-vertical', 'Alinhar à esquerda da página', () => alignSel('x', 0)), bt('align-center-vertical', 'Centralizar na largura', () => alignSel('x', .5)), bt('align-end-vertical', 'Alinhar à direita da página', () => alignSel('x', 1)),
    bt('align-start-horizontal', 'Alinhar ao topo da página', () => alignSel('y', 0)), bt('align-center-horizontal', 'Centralizar na altura', () => alignSel('y', .5)), bt('align-end-horizontal', 'Alinhar à base da página', () => alignSel('y', 1)),
    bt('bring-to-front', 'Trazer para a frente', () => orderSel(true)), bt('send-to-back', 'Enviar para trás', () => orderSel(false)),
    it.t === 'img' ? bt(it.free ? 'lock-open' : 'lock', it.free ? 'Proporção livre' : 'Proporção travada', () => modifySel(x => { x.free = !x.free; }), !it.free) : null));
  box.scrollTop = sc; refreshIcons();
}
/** Rola a página para o item não ficar escondido atrás da janela de edição. */
function revealItem(pg, it, panel) {
  const root = $$(`[data-id="${it.id}"]`, pageEl(pg) || document)[0]; if (!root) return;
  const r = root.getBoundingClientRect(), vr = viewer.getBoundingClientRect(), pt = panel.getBoundingClientRect().top, bottom = Math.min(vr.bottom, pt);
  if (r.top < vr.top + 10 || r.bottom > bottom - 10) {
    const want = vr.top + Math.max(12, (bottom - vr.top) / 2 - r.height / 2), need = r.top - want, room = viewer.scrollHeight - viewer.clientHeight - viewer.scrollTop;
    if (need > room) pagesEl.style.paddingBottom = (need - room + 12) + 'px';   // última página: abre espaço para rolar
    viewer.scrollTop += need;
  }
}

/* ===== Editar o texto que já existe no PDF ===== */
function nearestSpan(d, x, y) {
  let best = null, bd = 14;
  for (const s of d._tdivs || []) {
    if (!s.textContent.trim()) continue; const r = s.getBoundingClientRect(); if (!r.width) continue;
    const dd = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)); if (dd < bd) { bd = dd; best = s; }
  }
  return best;
}
/** Família, negrito e itálico da fonte usada no PDF. */
function guessFont(page, item, styles) {
  let name = '', bold = false, ital = false;
  try { const f = page.commonObjs.get(item.fontName); name = f.name || ''; bold = !!(f.bold || f.black); ital = !!f.italic; } catch (e) { }
  const gen = (styles && styles[item.fontName] && styles[item.fontName].fontFamily) || '', n = name.replace(/^[A-Z]{6}\+/, '');
  const f = /cour|mono|consol|typewriter/i.test(n) ? 'Courier' : /arial|helv|calibri|verdana|tahoma|roboto|sans|segoe|inter/i.test(n) ? 'Helvetica'
    : /times|serif|roman|georgia|garamond|cambria|minion|book|palat/i.test(n) ? 'Times' : /mono/i.test(gen) ? 'Courier' : /(^|\W)serif/i.test(gen) && !/sans/i.test(gen) ? 'Times' : 'Helvetica';
  return { f, b: bold || /bold|black|heavy|demi/i.test(n), i: ital || /ital|obli/i.test(n) };
}
/** Escala horizontal para o texto ocupar a mesma largura do original. */
function fitScale(it, str, w) {
  const n = measure(str, { ...it, hs: 1 }); if (!n) return 1; const k = clamp(w / n, .6, 1.4); return Math.abs(k - 1) < .008 ? 1 : +k.toFixed(4);
}
/** Junta os pedaços vizinhos da mesma linha (mesma base, fonte, tamanho e direção). */
function lineAround(items, k, M) {
  const g = i => { const it = items[i]; if (!it || typeof it.str !== 'string') return null; const t = pdfjsLib.Util.transform(M, it.transform), a = Math.atan2(t[1], t[0]);
    return { i, it, x: t[4], y: t[5], a, s: Math.hypot(t[2], t[3]) }; };
  const base = g(k), c = Math.cos(base.a), s = Math.sin(base.a), along = p => p.x * c + p.y * s, across = p => -p.x * s + p.y * c;
  const same = [];
  for (let i = 0; i < items.length; i++) { const p = g(i); if (!p || !p.it.str) continue;
    if (Math.abs(across(p) - across(base)) > base.s * .12) continue;
    if (p.it.str.trim() && (Math.abs(p.s - base.s) > base.s * .06 || Math.abs(p.a - base.a) > .02 || p.it.fontName !== base.it.fontName)) { same.push({ brk: true, u0: along(p), u1: along(p) + p.it.width }); continue; }
    same.push({ ...p, u0: along(p), u1: along(p) + p.it.width }); }
  same.sort((a, b) => a.u0 - b.u0); let i0 = same.findIndex(p => p.i === k), i1 = i0; const gap = base.s * .9;
  while (i0 > 0 && !same[i0 - 1].brk && same[i0].u0 - same[i0 - 1].u1 < gap) i0--;
  while (i1 < same.length - 1 && !same[i1 + 1].brk && same[i1 + 1].u0 - same[i1].u1 < gap) i1++;
  let run = same.slice(i0, i1 + 1); while (run.length && !run[0].it.str.trim()) run.shift(); while (run.length && !run[run.length - 1].it.str.trim()) run.pop();
  let str = ''; run.forEach((p, j) => { if (j && p.u0 - run[j - 1].u1 > base.s * .18 && !/\s$/.test(str) && !/^\s/.test(p.it.str)) str += ' '; str += p.it.str; });
  const last = run[run.length - 1], tail = last.it.str.length - last.it.str.trimEnd().length;
  let w = last.u1 - run[0].u0; if (tail && last.it.str.length) w -= last.it.width * tail / last.it.str.length * .5;
  return { str: str.trimEnd(), x: run[0].x, y: run[0].y, a: base.a, s: base.s, w };
}
/** Lê a cor do fundo e da letra numa ampliação do trecho, independente do zoom da tela. */
async function sampleColors(page, pg, box) {
  try {
    const k = Math.min(4, 1400 / Math.max(box.w, 1)), m = 3, cv = document.createElement('canvas');
    cv.width = Math.max(4, Math.round((box.w + 2 * m) * k)); cv.height = Math.max(4, Math.round((box.h + 2 * m) * k));
    const c = cv.getContext('2d', { willReadFrequently: true }); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    const vp = page.getViewport({ scale: k, rotation: pg.r0, offsetX: -(box.x - m) * k, offsetY: -(box.y - m) * k });
    await page.render({ canvasContext: c, viewport: vp }).promise;
    const d = c.getImageData(0, 0, cv.width, cv.height).data, cnt = new Map();
    const key = i => (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3;
    for (let i = 0; i < d.length; i += 4) { const q = key(i), e = cnt.get(q); if (e) { e.n++; } else cnt.set(q, { n: 1, c: [d[i], d[i + 1], d[i + 2]] }); }
    const list = [...cnt.values()].sort((a, b) => b.n - a.n), bg = list[0].c, dist = q => Math.abs(q[0] - bg[0]) + Math.abs(q[1] - bg[1]) + Math.abs(q[2] - bg[2]);
    let fg = null, score = 0; for (const e of list) { const ds = dist(e.c); if (ds < 60) continue; const sc = ds * Math.sqrt(e.n); if (sc > score) { score = sc; fg = e.c; } }
    const hex = q => '#' + q.map(v => v.toString(16).padStart(2, '0')).join(''); return { bg: hex(bg), fg: fg ? hex(fg) : '#000000' };
  } catch (e) { console.warn('cores', e); return null; }
}
let editBusy = false;
async function editSpan(sp, d) {
  const pg = pageByUid(d.dataset.uid), k = d._tdivs ? d._tdivs.indexOf(sp) : -1, items = d._titems;
  if (editBusy) return; if (k < 0 || !items[k] || !items[k].str.trim()) return toast('Não há texto editável aqui.');
  editBusy = true;
  try {
    const srcs = S.sources, page = await srcs.get(pg.src).doc.getPage(pg.idx + 1), M = page.getViewport({ scale: 1, rotation: pg.r0 }).transform;
    const L = lineAround(items, k, M), deg = Math.round(L.a * 1800 / Math.PI) / 10, ft = guessFont(page, items[k], d._tstyles);
    const it = newText({ text: L.str, s: +L.s.toFixed(2), ...ft, c: '#000000', bg: null, nw: true, edit: L.str, ow: L.w, rot: Math.abs(deg) < .2 ? 0 : deg });
    it.hs = fitScale(it, L.str, L.w); it.minw = 12; layoutText(it);
    /* a linha de base do texto novo cai exatamente sobre a do original */
    const place = () => { const [dx, dy] = rotVec(PAD - it.w / 2, baselineOffset(it) - it.h / 2, it.rot); it.x = L.x - dx - it.w / 2; it.y = L.y - dy - it.h / 2; }; place();
    if (!it.rot) it.maxw = Math.max(it.w, pg.bw - it.x - 8);
    const up = L.s * .92, dn = L.s * .25, cw = L.w + 1.6, ch = up + dn, [ox, oy] = rotVec(L.w / 2, (dn - up) / 2, it.rot);
    it.cov = { x: L.x + ox - cw / 2, y: L.y + oy - ch / 2, w: cw, h: ch, rot: it.rot, c: '#ffffff' };
    const col = await sampleColors(page, pg, bboxOf({ t: 'rect', ...it.cov })); if (srcs !== S.sources) return;
    if (col) { it.cov.c = col.bg; it.c = col.fg; }
    const pre = snap(); pg.items.push(it); renderOverlay(pg); selectItem(pg, it);
    openTextEditor(pg, it, { pre, isNew: true, unchangedRemoves: true });
  } catch (e) { console.error(e); toast('Não foi possível editar este trecho.'); }
  finally { editBusy = false; }
}
