'use strict';
/* ===== Assinaturas, rubricas, carimbos, imagens e marcas ===== */
const SIGN_KEY = 'pdfpro.signs';
function loadSigns() { try { return JSON.parse(localStorage.getItem(SIGN_KEY) || '[]'); } catch (e) { return []; } }
function saveSigns(list) { try { localStorage.setItem(SIGN_KEY, JSON.stringify(list.slice(0, 12))); } catch (e) { toast('Sem espaço para guardar a assinatura.'); } }

function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
function visibleCenter(pg) {
  const d = pageEl(pg), r = $('.ov', d).getBoundingClientRect(), vr = viewer.getBoundingClientRect();
  const cx = clamp((vr.left + vr.right) / 2, r.left + 20, r.right - 20);
  const top = Math.max(vr.top, r.top), bot = Math.min(vr.bottom, r.bottom);
  const cy = clamp((top + bot) / 2, r.top + 20, r.bottom - 20);
  return v2b(pg, (cx - r.left) / S.zoom, (cy - r.top) / S.zoom);
}
/** Coloca uma imagem (assinatura, carimbo, foto) na página visível. */
async function placeAsset(src, { w = 160, kind = 'img' } = {}) {
  const img = await loadImg(src);
  const pg = curPage(); const a = uid(); S.assets[a] = src;
  w = Math.min(w, pg.bw * .8); const hh = w * img.naturalHeight / img.naturalWidth;
  const [cx, cy] = visibleCenter(pg);
  const it = { id: uid(), t: 'img', a, x: clamp(cx - w / 2, 0, pg.bw - w), y: clamp(cy - hh / 2, 0, pg.bh - hh), w, h: hh, k: kind };
  const pre = snap(); pg.items.push(it); pushUndo(pre); renderOverlay(pg); selectItem(pg, it);
  toast('Arraste para posicionar e use a alça para redimensionar.');
}
function trimCanvas(cv, pad = 6) {
  const ctx = cv.getContext('2d'), w = cv.width, hh = cv.height, d = ctx.getImageData(0, 0, w, hh).data;
  let x0 = w, y0 = hh, x1 = 0, y1 = 0;
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0 || y1 <= y0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(hh - 1, y1 + pad);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/* ===== Gerenciador de assinaturas ===== */
function openSignSheet(kind) {
  const title = kind === 'initials' ? 'Rubrica' : 'Assinatura';
  const api = openSheet(title, (b, close, api) => {
    const render = () => {
      b.textContent = '';
      const list = loadSigns().filter(s => s.kind === kind);
      b.append(h('p', { class: 'hint', style: { margin: '0 0 12px' } }, list.length ? 'Toque para inserir no documento.' : `Você ainda não criou ${kind === 'initials' ? 'uma rubrica' : 'uma assinatura'}.`));
      const grid = h('div', { class: 'siggrid' });
      list.forEach(s => {
        const c = h('div', { class: 'sigcard', onclick: () => { close(); placeAsset(s.src, { w: kind === 'initials' ? 70 : 150, kind: 'sign' }); } },
          h('img', { src: s.src, alt: title }),
          h('button', { class: 'del', 'aria-label': 'Excluir', onclick: ev => { ev.stopPropagation(); saveSigns(loadSigns().filter(x => x.id !== s.id)); render(); } }, ic('x')));
        grid.append(c);
      });
      b.append(grid, h('button', { class: 'btn block', style: { marginTop: '14px' }, onclick: () => openSignCreator(kind, render) }, ic('plus'), kind === 'initials' ? 'Criar rubrica' : 'Criar assinatura'));
      refreshIcons();
    };
    render();
  });
}

function openSignCreator(kind, done) {
  openSheet(kind === 'initials' ? 'Nova rubrica' : 'Nova assinatura', (b, close, api) => {
    let mode = 'draw', result = null, color = '#111827';
    const seg = h('div', { class: 'seg' });
    const pane = h('div');
    const modes = [['draw', 'Desenhar'], ['type', 'Digitar'], ['img', 'Imagem']];
    const show = m => { mode = m; $$('button', seg).forEach((x, i) => x.classList.toggle('on', modes[i][0] === m)); pane.textContent = ''; ({ draw: drawPane, type: typePane, img: imgPane })[m](); refreshIcons(); };
    modes.forEach(([k, l]) => seg.append(h('button', { onclick: () => show(k) }, l)));
    b.append(seg, pane);
    const colorRow = () => h('div', { class: 'colors', style: { marginTop: '12px' } }, ...['#111827', '#1d4ed8', '#b91c1c'].map(c => h('button', { class: 'swatch' + (c === color ? ' on' : ''), style: { background: c }, 'aria-label': c, onclick: ev => { color = c; $$('.swatch', ev.currentTarget.parentNode).forEach(x => x.classList.remove('on')); ev.currentTarget.classList.add('on'); pane._recolor && pane._recolor(); } })));

    function drawPane() {
      const cv = h('canvas', { class: 'sigpad', width: 1000, height: 400 }); const wrap = h('div', { class: 'sigline' }, cv); pane.append(wrap);
      const ctx = cv.getContext('2d'); ctx.lineCap = ctx.lineJoin = 'round'; let drawing = false, last = null, strokes = [];
      const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
      const redraw = () => { ctx.clearRect(0, 0, cv.width, cv.height); ctx.strokeStyle = color; ctx.lineWidth = 7;
        strokes.forEach(st => { ctx.beginPath(); st.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); if (st.length === 1) ctx.lineTo(st[0][0] + .1, st[0][1]); ctx.stroke(); }); };
      pane._recolor = redraw;
      cv.addEventListener('pointerdown', e => { drawing = true; cv.setPointerCapture(e.pointerId); strokes.push([pos(e)]); redraw(); e.preventDefault(); });
      cv.addEventListener('pointermove', e => { if (!drawing) return; strokes[strokes.length - 1].push(pos(e)); redraw(); });
      const end = () => { drawing = false; };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
      pane.append(colorRow(), h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn', onclick: () => { strokes = []; redraw(); } }, ic('eraser'), 'Limpar')));
      result = () => { if (!strokes.length) return null; const t = trimCanvas(cv); return t && t.toDataURL('image/png'); };
    }
    function typePane() {
      const fonts = ['Dancing Script', 'Caveat', 'Homemade Apple', 'Mr Dafoe', 'Sacramento', 'Allura']; let font = fonts[0];
      const inp = h('input', { type: 'text', placeholder: kind === 'initials' ? 'Suas iniciais' : 'Seu nome', style: { width: '100%', border: '1px solid var(--line)', background: 'var(--surface2)', borderRadius: '10px', padding: '12px' } });
      const chips = h('div', { class: 'fontchips' });
      const draw = () => { chips.textContent = ''; fonts.forEach(f => chips.append(h('button', { class: f === font ? 'on' : '', style: { fontFamily: `"${f}", cursive`, color }, onclick: () => { font = f; draw(); } }, inp.value || (kind === 'initials' ? 'AB' : 'Seu nome')))); };
      inp.addEventListener('input', draw); pane._recolor = draw;
      pane.append(inp, chips, colorRow()); draw();
      result = async () => {
        const t = inp.value.trim(); if (!t) return null;
        try { await document.fonts.load(`110px "${font}"`, t); } catch (e) { }
        const cv = document.createElement('canvas'); cv.width = 1400; cv.height = 360; const c = cv.getContext('2d');
        c.font = `120px "${font}", cursive`; c.fillStyle = color; c.textBaseline = 'middle'; c.fillText(t, 30, 180, 1340);
        const tr = trimCanvas(cv, 10); return tr && tr.toDataURL('image/png');
      };
    }
    function imgPane() {
      const prev = h('div', { class: 'sigcard', style: { cursor: 'default', marginBottom: '12px' } }, h('span', { class: 'hint' }, 'Escolha uma imagem (foto, PNG, JPG) ou um PDF com a sua assinatura.'));
      const chk = h('input', { type: 'checkbox', checked: true }); let raw = null;
      const proc = async () => {
        if (!raw) return; const im = await loadImg(raw); const cv = document.createElement('canvas'); const k = Math.min(1, 1000 / im.naturalWidth);
        cv.width = im.naturalWidth * k; cv.height = im.naturalHeight * k; const c = cv.getContext('2d'); c.drawImage(im, 0, 0, cv.width, cv.height);
        if (chk.checked) { const d = c.getImageData(0, 0, cv.width, cv.height), a = d.data;
          for (let i = 0; i < a.length; i += 4) { const l = .299 * a[i] + .587 * a[i + 1] + .114 * a[i + 2]; const al = clamp((235 - l) / 90, 0, 1); a[i + 3] = Math.round(al * 255); if (al > 0) { a[i] = a[i] * .35; a[i + 1] = a[i + 1] * .35; a[i + 2] = a[i + 2] * .55; } }
          c.putImageData(d, 0, 0); }
        const t = chk.checked ? trimCanvas(cv, 8) : cv; if (!t) return;
        const url = t.toDataURL('image/png'); prev.textContent = ''; prev.append(h('img', { src: url, style: { background: 'repeating-conic-gradient(#eee 0 25%,#fff 0 50%) 0 0/14px 14px' } })); prev._url = url;
      };
      chk.onchange = proc;
      pane.append(prev, h('button', { class: 'btn block', onclick: async () => {
          const [f] = await pickFiles('image/*,application/pdf,.pdf'); if (!f) return;
          try {
            if (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name)) {
              const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise, pg = await doc.getPage(1);
              const w1 = pg.getViewport({ scale: 1 }).width, vp = pg.getViewport({ scale: Math.min(3, 1400 / w1) });
              const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height; const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
              await pg.render({ canvasContext: c, viewport: vp }).promise; raw = cv.toDataURL('image/png');
            } else raw = URL.createObjectURL(f);
            await proc();
          } catch (e) { toast('Não foi possível ler este arquivo.'); }
        } }, ic('image-plus'), 'Escolher imagem ou PDF'),
        h('label', { class: 'row', style: { marginTop: '12px', fontSize: '13px' } }, chk, 'Remover fundo branco (deixa só o traço)'));
      result = () => prev._url || null;
    }
    show('draw');
    sheetFooter(api, h('button', { class: 'btn', onclick: close }, 'Cancelar'), h('button', { class: 'btn primary', onclick: async () => {
      const url = await result(); if (!url) return toast('Crie a ' + (kind === 'initials' ? 'rubrica' : 'assinatura') + ' primeiro.');
      const list = loadSigns(); list.unshift({ id: uid(), kind, src: url }); saveSigns(list); close(); done && done();
    } }, 'Salvar'));
  });
}

/* ===== Carimbos ===== */
const STAMPS = [['APROVADO', '#16a34a'], ['REPROVADO', '#dc2626'], ['CONFIDENCIAL', '#dc2626'], ['RASCUNHO', '#6b7280'], ['ORIGINAL', '#2563eb'], ['CÓPIA', '#6b7280'], ['URGENTE', '#ea580c'], ['PAGO', '#16a34a'], ['REVISADO', '#2563eb'], ['ASSINADO', '#7c3aed']];
const STAMP_KEY = 'pdfpro.stamps';
const loadStamps = () => { try { return JSON.parse(localStorage.getItem(STAMP_KEY) || '[]'); } catch (e) { return []; } };
const saveStamps = l => { try { localStorage.setItem(STAMP_KEY, JSON.stringify(l.slice(0, 20))); } catch (e) { toast('Sem espaço para guardar o carimbo.'); } };
const STAMP_SHAPES = [['rect', 'Retângulo'], ['round', 'Arredondado'], ['oval', 'Oval'], ['double', 'Borda dupla'], ['none', 'Sem borda']];
const STAMP_FONTS = [['Inter, Helvetica, Arial, sans-serif', 'Moderna'], ['"Times New Roman", Times, serif', 'Clássica'], ['"Courier New", monospace', 'Máquina'], ['"Caveat", cursive', 'Manuscrita']];
/** Desenha um carimbo e devolve PNG (dataURL). */
function stampImage(text, color, o = {}) {
  const { sub = '', shape = 'rect', tilt = 0, font = STAMP_FONTS[0][0], weight = 800, fill = false } = o;
  const cv = document.createElement('canvas'); cv.width = 1400; cv.height = 800; const c = cv.getContext('2d');
  c.translate(700, 400); c.rotate(tilt * Math.PI / 180);
  const fs = 150, sfs = 62; c.font = `${weight} ${fs}px ${font}`;
  const tw = Math.min(1100, c.measureText(text).width), hasSub = !!sub;
  const bw = Math.max(tw + 120, 300), bh = hasSub ? 380 : 240, x = -bw / 2, y = -bh / 2;
  c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 14; c.lineJoin = 'round';
  const path = (ix, iy, iw, ih) => { c.beginPath();
    if (shape === 'oval') c.ellipse(0, 0, iw / 2 * 1.12, ih / 2 * 1.35, 0, 0, Math.PI * 2);
    else if (shape === 'round') c.roundRect ? c.roundRect(ix, iy, iw, ih, ih / 2) : c.rect(ix, iy, iw, ih);
    else c.roundRect ? c.roundRect(ix, iy, iw, ih, 18) : c.rect(ix, iy, iw, ih); };
  if (shape !== 'none') {
    if (fill) { c.globalAlpha = .12; path(x, y, bw, bh); c.fill(); c.globalAlpha = 1; }
    path(x, y, bw, bh); c.stroke();
    if (shape === 'double') { c.lineWidth = 6; path(x + 22, y + 22, bw - 44, bh - 44); c.stroke(); }
  }
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = color;
  c.font = `${weight} ${fs}px ${font}`; c.fillText(text, 0, hasSub ? -62 : 4, Math.max(200, bw - 100));
  if (hasSub) { c.font = `600 ${sfs}px ${font}`; c.fillText(sub, 0, 92, Math.max(200, bw - 100)); }
  const t = trimCanvas(cv, 6); return t ? t.toDataURL('image/png') : null;
}
function openStampSheet() {
  openSheet('Carimbos', (b, close) => {
    const put = (src, w = 150) => { close(); placeAsset(src, { w, kind: 'stamp' }); };
    b.append(h('button', { class: 'btn primary block', onclick: () => { close(); openStampCreator(); } }, ic('wand-sparkles'), 'Criar carimbo personalizado'));
    const mine = loadStamps();
    if (mine.length) {
      b.append(h('div', { class: 'fld', style: { margin: '16px 0 8px' } }, h('span', {}, 'Meus carimbos')));
      const g = h('div', { class: 'siggrid' });
      mine.forEach(m => g.append(h('div', { class: 'sigcard', onclick: () => put(m.src) }, h('img', { src: m.src }),
        h('button', { class: 'del', 'aria-label': 'Excluir', onclick: ev => { ev.stopPropagation(); saveStamps(loadStamps().filter(x => x.id !== m.id)); close(); openStampSheet(); } }, ic('x')))));
      b.append(g);
    }
    b.append(h('div', { class: 'fld', style: { margin: '16px 0 8px' } }, h('span', {}, 'Modelos prontos')));
    const g2 = h('div', { class: 'siggrid' });
    STAMPS.forEach(([t, c]) => g2.append(h('div', { class: 'sigcard', onclick: () => put(stampImage(t, c)) }, h('img', { src: stampImage(t, c) }))));
    b.append(g2);
    refreshIcons();
  });
}
function openStampCreator() {
  openSheet('Criar carimbo', (b, close, api) => {
    const st = { text: 'APROVADO', sub: '', color: '#16a34a', shape: 'rect', tilt: 0, font: STAMP_FONTS[0][0], weight: 800, fill: false, date: false };
    const prev = h('div', { class: 'sigcard', style: { cursor: 'default', aspectRatio: '5/2', marginBottom: '14px' } });
    const cur = () => stampImage(st.text.trim() || ' ', st.color, { sub: st.date ? new Date().toLocaleDateString('pt-BR') + (st.sub ? ' · ' + st.sub : '') : st.sub, shape: st.shape, tilt: st.tilt, font: st.font, weight: st.weight, fill: st.fill });
    const draw = async () => { try { await document.fonts.load('40px Caveat'); } catch (e) { } const u = cur(); prev.textContent = ''; if (u) prev.append(h('img', { src: u })); };
    const txt = h('input', { type: 'text', value: st.text, maxlength: 30 }); txt.oninput = () => { st.text = txt.value.toUpperCase(); draw(); };
    const sub = h('input', { type: 'text', placeholder: 'Ex.: nome, setor, nº do documento', maxlength: 36 }); sub.oninput = () => { st.sub = sub.value; draw(); };
    const dt = h('input', { type: 'checkbox' }); dt.onchange = () => { st.date = dt.checked; draw(); };
    const chips = (list, key, cast = x => x) => { const r = h('div', { class: 'row', style: { flexWrap: 'wrap', marginBottom: '14px' } });
      const rd = () => { r.textContent = ''; list.forEach(([v, l]) => r.append(h('button', { class: 'chip' + (st[key] === v ? ' on' : ''), onclick: () => { st[key] = v; rd(); draw(); } }, l))); }; rd(); return r; };
    const cs = h('div', { class: 'colors', style: { marginBottom: '14px' } });
    const dc = () => { cs.textContent = ''; ['#16a34a', '#dc2626', '#2563eb', '#ea580c', '#7c3aed', '#111827', '#6b7280'].forEach(c => cs.append(h('button', { class: 'swatch' + (c === st.color ? ' on' : ''), style: { background: c }, onclick: () => { st.color = c; dc(); draw(); } })));
      const ci = h('input', { type: 'color', value: st.color, style: { width: '30px', height: '30px', border: 0, padding: 0, background: 'none' } }); ci.oninput = () => { st.color = ci.value; draw(); }; cs.append(ci); }; dc();
    const fl = h('input', { type: 'checkbox' }); fl.onchange = () => { st.fill = fl.checked; draw(); };
    b.append(prev,
      h('label', { class: 'fld' }, h('span', {}, 'Texto principal'), txt),
      h('label', { class: 'fld' }, h('span', {}, 'Segunda linha (opcional)'), sub),
      h('label', { class: 'row', style: { marginBottom: '14px', fontSize: '13px' } }, dt, 'Incluir a data de hoje'),
      h('div', { class: 'fld' }, h('span', {}, 'Cor')), cs,
      h('div', { class: 'fld' }, h('span', {}, 'Formato')), chips(STAMP_SHAPES, 'shape'),
      h('div', { class: 'fld' }, h('span', {}, 'Letra')), chips(STAMP_FONTS, 'font'),
      h('div', { class: 'fld' }, h('span', {}, 'Inclinação')), chips([[0, 'Reto'], [-8, 'Leve'], [-16, 'Inclinado']], 'tilt'),
      h('label', { class: 'row', style: { fontSize: '13px' } }, fl, 'Fundo suave colorido'));
    draw();
    sheetFooter(api,
      h('button', { class: 'btn', onclick: () => { const u = cur(); if (!u) return; const l = loadStamps(); l.unshift({ id: uid(), src: u }); saveStamps(l); close(); placeAsset(u, { w: 150, kind: 'stamp' }); } }, 'Salvar e inserir'),
      h('button', { class: 'btn primary', onclick: () => { const u = cur(); close(); u && placeAsset(u, { w: 150, kind: 'stamp' }); } }, 'Inserir'));
  });
}

/* ===== Marcas rápidas: data, ✓ e ✗ ===== */
function addDate() {
  const pg = curPage(), [cx, cy] = visibleCenter(pg), d = new Date();
  const txt = d.toLocaleDateString('pt-BR');
  const it = newText({ text: txt, s: 12, w: 80, nw: true, c: '#111111', x: cx - 40, y: cy - 8 }); layoutText(it);
  const pre = snap(); pg.items.push(it); pushUndo(pre); renderOverlay(pg); selectItem(pg, it);
}
function addMark(kind) {
  const pg = curPage(), [cx, cy] = visibleCenter(pg), s = 30;
  const paths = kind === 'check'
    ? [[[cx - s * .55, cy + s * .02], [cx - s * .2, cy + s * .42], [cx + s * .75, cy - s * .62]]]
    : [[[cx - s * .45, cy - s * .45], [cx + s * .45, cy + s * .45]], [[cx + s * .45, cy - s * .45], [cx - s * .45, cy + s * .45]]];
  const it = { id: uid(), t: 'ink', paths, c: '#111111', lw: 3.5, sharp: true };
  const pre = snap(); pg.items.push(it); pushUndo(pre); renderOverlay(pg); selectItem(pg, it);
}

/* ===== Imagem do aparelho ===== */
async function fileToImageData(file, maxDim = 1800, keepAlpha = false) {
  const url = URL.createObjectURL(file);
  try {
    const im = await loadImg(url); const k = Math.min(1, maxDim / Math.max(im.naturalWidth, im.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
    const c = cv.getContext('2d'); if (!keepAlpha) { c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); }
    c.drawImage(im, 0, 0, cv.width, cv.height);
    const png = keepAlpha || /png|gif|webp/i.test(file.type);
    return { src: cv.toDataURL(png ? 'image/png' : 'image/jpeg', .88), w: cv.width, h: cv.height };
  } finally { URL.revokeObjectURL(url); }
}
async function addImageFlow() {
  const [f] = await pickFiles('image/*'); if (!f) return;
  await busy('Carregando imagem…', async () => { const r = await fileToImageData(f, 1600, true); await placeAsset(r.src, { w: 200, kind: 'image' }); });
}
