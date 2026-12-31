'use strict';
/* ===== Visualizador: carregamento, renderização, zoom, busca, índice, formulários ===== */
const pagesEl = $('#pages'), viewer = $('#viewer');

(function setupPdfJs() {
  const WORKER = new URL('vendor/pdf.worker.min.js', location.href).href;
  pdfjsLib.GlobalWorkerOptions.workerSrc = window.PDF_WORKER_SRC || WORKER;
  // worker de outra origem precisa passar por um blob
  if (!window.PDF_WORKER_SRC) {
    try {
      const b = new Blob([`importScripts("${WORKER}");`], { type: 'text/javascript' });
      pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(b);
    } catch (e) { /* usa o padrão */ }
  }
})();

/* ===== Coordenadas =====
   Itens ficam em "espaço base": a página na rotação nativa (r0), escala 1 (1 unidade = 1 ponto).
   A rotação feita pelo usuário (u) só afeta a exibição. */
const pageByUid = u => S.pages.find(p => p.uid === u);
const pageEl = pg => pagesEl.querySelector(`.pg[data-uid="${pg.uid}"]`);
const viewDims = pg => (pg.u % 180 ? [pg.bh, pg.bw] : [pg.bw, pg.bh]);
function b2v(pg, x, y) {
  switch (pg.u) { case 90: return [pg.bh - y, x]; case 180: return [pg.bw - x, pg.bh - y]; case 270: return [y, pg.bw - x]; default: return [x, y]; }
}
function v2b(pg, X, Y) {
  switch (pg.u) { case 90: return [Y, pg.bh - X]; case 180: return [pg.bw - X, pg.bh - Y]; case 270: return [pg.bw - Y, X]; default: return [X, Y]; }
}
function v2bVec(pg, dx, dy) {
  switch (pg.u) { case 90: return [dy, -dx]; case 180: return [-dx, -dy]; case 270: return [-dy, dx]; default: return [dx, dy]; }
}
function normRect(ax, ay, bx, by) { return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) }; }

/* ===== Carregar documentos ===== */
async function addSource(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return addSourceBytes(bytes, file.name || 'documento.pdf');
}
async function addSourceBytes(bytes, name, id = uid()) {
  const doc = await openPdf(bytes, name);
  let perms = null; try { perms = await doc.getPermissions(); } catch (e) { }
  const enc = hasEncrypt(bytes);
  S.sources.set(id, { id, name, bytes, doc, enc, locked: !!(perms && !perms.includes(8) && !perms.includes(32)) });
  return id;
}
/** Abre com o pdf.js, pedindo a senha quando o arquivo exigir. */
async function openPdf(bytes, name) {
  const task = pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false });
  let gaveUp = false, pw = '';
  task.onPassword = async (update, reason) => {
    const b = $('#busy'), was = b.hidden; b.hidden = true;
    const v = await askText(reason === 2 ? 'Senha incorreta' : 'PDF protegido por senha', { label: 'Senha de “' + name + '”', type: 'password', ok: 'Abrir' });
    b.hidden = was;
    if (v === null) { gaveUp = true; task.destroy(); } else { pw = v; update(v); }
  };
  try { const d = await task.promise; d._pw = pw; return d; }
  catch (e) { throw new Error(gaveUp ? 'Abertura cancelada: o PDF pede senha.' : 'Não foi possível abrir este arquivo. Ele é mesmo um PDF?'); }
}
/** O arquivo tem criptografia? Procura /Encrypt no trailer. */
function hasEncrypt(bytes) {
  const pat = [47, 69, 110, 99, 114, 121, 112, 116];   // "/Encrypt"
  outer: for (let i = bytes.length - pat.length; i >= 0; i--) {
    if (bytes[i] !== 47) continue;
    for (let k = 1; k < pat.length; k++) if (bytes[i + k] !== pat[k]) continue outer;
    if (bytes[i + pat.length] !== 77) return true;     // 77 = "M" de /EncryptMetadata
  }
  return false;
}
async function pageRecords(srcId, indices) {
  const src = S.sources.get(srcId); const out = [];
  const list = indices || [...Array(src.doc.numPages).keys()];
  for (const i of list) {
    const page = await src.doc.getPage(i + 1);
    const vp = page.getViewport({ scale: 1, rotation: page.rotate });
    out.push({ uid: uid(), src: srcId, idx: i, r0: page.rotate % 360, u: 0, bw: vp.width, bh: vp.height, items: [] });
  }
  return out;
}
function blankRecord(w = 595.28, h = 841.89) { return { uid: uid(), src: null, idx: 0, r0: 0, u: 0, bw: w, bh: h, items: [], blank: true }; }

async function openDocument(pageList, name, st = null) {
  S.pages = pageList; S.name = name || 'documento.pdf';
  S.undo = []; S.redo = []; S.sel = null; S.tool = null; S.form = {}; S.formTouched = {}; S.wm = null;
  S.hf = HF0(); S.meta = {};
  S.dirty = false;
  if (st) { S.form = st.form || {}; S.formTouched = st.formTouched || {}; S.wm = st.wm || null; S.hf = st.hf || HF0(); S.dirty = !!st.dirty; S.assets = st.assets || S.assets; }
  updateUndoUi();
  $('#home').hidden = true; $('#editor').hidden = false;
  $('#docName').textContent = S.name;
  buildViewer(); setTab('view', false);
  if (st && st.meta) S.meta = st.meta; else loadMeta();
  await new Promise(r => requestAnimationFrame(r)); initialZoom();
  if (st && st.page) scrollToPage(st.page, false);
}
async function loadMeta() {
  const first = S.pages.find(p => p.src), srcs = S.sources; if (!first) return;
  try { const m = await srcs.get(first.src).doc.getMetadata(); const i = m.info || {}; if (S.sources !== srcs) return;
    S.meta = { title: i.Title || '', author: i.Author || '', subject: i.Subject || '', keywords: i.Keywords || '' }; } catch (e) { }
}

/* ===== Montagem do visualizador ===== */
const io = new IntersectionObserver(es => {
  for (const e of es) { const d = e.target; d._vis = e.isIntersecting; if (e.isIntersecting) scheduleRender(d); else releasePage(d); }
}, { root: viewer, rootMargin: '120% 0px' });

function buildViewer() {
  const keep = viewer.scrollTop;
  io.disconnect(); rq.length = 0; pagesEl.textContent = '';
  S.pages.forEach(pg => pagesEl.append(makePageEl(pg)));
  markSelected();
  viewer.scrollTop = keep;
  updateBadge(); updateInfo(); applyToolClass();
}
function makePageEl(pg) {
  const d = h('div', { class: 'pg', 'data-uid': pg.uid }, h('canvas'), h('div', { class: 'cvl' }), h('div', { class: 'hlg' }), h('div', { class: 'tl' }), h('div', { class: 'fm' }), h('div', { class: 'ov' }));
  sizePage(pg, d); renderOverlay(pg, d); io.observe(d);
  return d;
}
function sizePage(pg, d) {
  const [w, h2] = viewDims(pg), z = S.zoom;
  d.style.width = w * z + 'px'; d.style.height = h2 * z + 'px';
  for (const c of ['.tl', '.ov', '.fm', '.cvl']) {
    const e = $(c, d); e.style.width = w + 'px'; e.style.height = h2 + 'px'; e.style.transform = `scale(${z})`;
  }
}
function refreshPage(pg) { // depois de girar etc.
  const d = pageEl(pg); if (!d) return;
  d._rz = null; d._tlk = null; d._fk = null; sizePage(pg, d); renderOverlay(pg); if (d._vis) scheduleRender(d);
}

const rq = []; let rbusy = false;
function scheduleRender(d) { if (!rq.includes(d)) rq.push(d); pump(); }
async function pump() {
  if (rbusy) return; rbusy = true;
  while (rq.length) {
    const d = rq.shift(); if (!d.isConnected || !d._vis) continue;
    try { await renderPage(d); } catch (e) { console.warn('render', e); }
  }
  rbusy = false;
}
function releasePage(d) {
  const cv = $('canvas', d); if (cv && cv.width > 1) { cv.width = cv.height = 1; } d._rz = null;
}
async function renderPage(d) {
  const pg = pageByUid(d.dataset.uid); if (!pg) return;
  const rot = (pg.r0 + pg.u) % 360;
  const key = S.zoom.toFixed(2) + '|' + rot;
  if (d._rz === key) return;
  const [vw, vh] = viewDims(pg);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const sc = Math.min(S.zoom * dpr, 4096 / Math.max(vw, vh), 18e6 / (vw * vh));
  const nc = document.createElement('canvas');
  nc.width = Math.max(1, Math.round(vw * sc)); nc.height = Math.max(1, Math.round(vh * sc));
  if (pg.blank) {
    const c = nc.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, nc.width, nc.height);
  } else {
    const src = S.sources.get(pg.src); const page = await src.doc.getPage(pg.idx + 1);
    const vp = page.getViewport({ scale: nc.width / vw, rotation: rot });
    await page.render({ canvasContext: nc.getContext('2d'), viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
    d._vpb = page.getViewport({ scale: 1, rotation: pg.r0 });
    if (d._tlk !== rot) await buildTextLayer(d, page, rot);
    if (d._fk !== rot) await buildForms(d, pg, page);
  }
  if (!d.isConnected) return;
  const old = $('canvas', d); d.replaceChild(nc, old); d._rz = key;
  applySearchMarks(d);
}
async function buildTextLayer(d, page, rot) {
  const tl = $('.tl', d); tl.textContent = ''; tl.style.setProperty('--scale-factor', 1);
  const vp = page.getViewport({ scale: 1, rotation: rot });
  const content = await page.getTextContent();
  const divs = [];
  const task = pdfjsLib.renderTextLayer({ textContentSource: content, container: tl, viewport: vp, textDivs: divs });
  await task.promise;
  d._titems = content.items; d._tdivs = divs; d._tstyles = content.styles; d._tlk = rot;
}

/* ===== Zoom ===== */
let zt;
function setZoom(z, focus) {
  z = clamp(z, .4, 5); if (Math.abs(z - S.zoom) < .004) return;
  const r = z / S.zoom, vr = viewer.getBoundingClientRect();
  const fx = focus ? focus.x - vr.left : viewer.clientWidth / 2, fy = focus ? focus.y - vr.top : viewer.clientHeight / 2;
  const sl = viewer.scrollLeft, st = viewer.scrollTop;
  S.zoom = z; pagesEl.style.setProperty('--iz', 1 / z);
  $$('.pg', pagesEl).forEach(d => sizePage(pageByUid(d.dataset.uid), d));
  viewer.scrollLeft = (sl + fx) * r - fx; viewer.scrollTop = (st + fy) * r - fy;
  clearTimeout(zt); zt = setTimeout(() => $$('.pg', pagesEl).forEach(d => d._vis && scheduleRender(d)), 160);
  updateBadge();
}
function fitWidth() {
  if (!S.pages.length) return;
  const maxW = Math.max(...S.pages.map(p => viewDims(p)[0]));
  const avail = viewer.clientWidth - (innerWidth > 900 ? 40 : 24);
  setZoom(clamp(avail / maxW, .4, innerWidth > 900 ? 1.6 : 3));
}
function fitPage() {
  const pg = curPage(); if (!pg) return; const [w, hh] = viewDims(pg), i = currentIndex();
  setZoom(Math.min((viewer.clientWidth - 24) / w, (viewer.clientHeight - 24) / hh)); scrollToPage(i, false);
}
function initialZoom() { if (CFG.zoom === 'page') fitPage(); else if (CFG.zoom === '100') setZoom(96 / 72); else fitWidth(); }
/* girar o aparelho ou redimensionar: refaz o ajuste à largura e mantém a página */
let _vw = 0;
new ResizeObserver(() => {
  const w = viewer.clientWidth; if (!w || !_vw || Math.abs(w - _vw) < 2) { _vw = w || _vw; return; }
  _vw = w; if (S.pages.length && !$('#editor').hidden && CFG.zoom !== '100') { const i = currentIndex(); fitWidth(); scrollToPage(i, false); }
}).observe(viewer);
// pinça com dois dedos e Ctrl+roda
(function pinch() {
  let d0 = 0, z0 = 1;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  viewer.addEventListener('touchstart', e => { if (e.touches.length === 2) { cancelGesture(); d0 = dist(e.touches); z0 = S.zoom; } }, { passive: true });
  viewer.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && d0) {
      e.preventDefault();
      setZoom(z0 * dist(e.touches) / d0, { x: (e.touches[0].clientX + e.touches[1].clientX) / 2, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 });
    }
  }, { passive: false });
  viewer.addEventListener('touchend', e => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
  viewer.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); setZoom(S.zoom * (e.deltaY < 0 ? 1.1 : .9), { x: e.clientX, y: e.clientY }); } }, { passive: false });
})();

/* ===== Página atual / navegação ===== */
function currentIndex() {
  const mid = viewer.getBoundingClientRect(); const cy = mid.top + mid.height * .4;
  let best = 0, bd = 1e9; const ds = $$('.pg', pagesEl);
  ds.forEach((d, i) => { const r = d.getBoundingClientRect(); const dd = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0; if (dd < bd) { bd = dd; best = i; } });
  return best;
}
const curPage = () => S.pages[currentIndex()];
function updateBadge() { $('#pagebadge').textContent = `${S.pages.length ? currentIndex() + 1 : 0} / ${S.pages.length}`; }
function updateInfo() { $('#docInfo').textContent = `${S.pages.length} página${S.pages.length === 1 ? '' : 's'}`; }
function scrollToPage(i, smooth = true) {
  const d = $$('.pg', pagesEl)[clamp(i, 0, S.pages.length - 1)]; if (!d) return;
  viewer.scrollTo({ top: d.offsetTop - 12, behavior: smooth ? 'smooth' : 'auto' });
}
let sraf = 0;
viewer.addEventListener('scroll', () => { if (sraf) return; sraf = requestAnimationFrame(() => { sraf = 0; updateBadge(); if (S.sel && !gesture) placeCtx(); }); }, { passive: true });
$('#pagebadge').addEventListener('click', async () => {
  const v = await askText('Ir para a página', { label: `1 a ${S.pages.length}`, type: 'number', value: String(currentIndex() + 1), ok: 'Ir' });
  if (v) scrollToPage(parseInt(v, 10) - 1);
});

/* ===== Desfazer/Refazer: aplica um estado ===== */
function applyState(str) {
  const next = JSON.parse(str);
  const same = next.length === S.pages.length && next.every((p, i) => p.uid === S.pages[i].uid && p.u === S.pages[i].u);
  const keepSel = S.sel; S.sel = null;
  if (same) {
    next.forEach((p, i) => { const cur = S.pages[i]; if (JSON.stringify(cur.items) !== JSON.stringify(p.items)) { cur.items = p.items; renderOverlay(cur); } });
  } else { S.pages = next; buildViewer(); }
  if (keepSel) { updateCtx(); }
  updateInfo(); updateBadge(); updateCtx();
}

/* ===== Busca ===== */
const fold = s => s.split('').map(c => c.normalize('NFD')[0].toLowerCase()).join('');
const search = { q: '', hits: [], cur: -1, cache: new Map(), run: 0 };
async function pageText(pg) {
  const key = pg.src + ':' + pg.idx; if (search.cache.has(key)) return search.cache.get(key);
  const page = await S.sources.get(pg.src).doc.getPage(pg.idx + 1);
  const c = await page.getTextContent();
  let text = ''; const offs = [];
  c.items.forEach((it, k) => { offs.push([text.length, text.length + it.str.length, k]); text += it.str + (it.hasEOL || !it.str ? ' ' : ''); });
  const val = { text: fold(text), offs }; search.cache.set(key, val); return val;
}
async function runSearch(q) {
  const run = ++search.run, pages = S.pages, srcs = S.sources;   // uma busca nova (ou troca de aba) cancela a anterior
  search.q = q.trim(); search.hits = []; search.cur = -1;
  $$('.tl span.hit,.tl span.cur').forEach(s => s.classList.remove('hit', 'cur'));
  if (search.q.length < 1) { $('#qCount').textContent = ''; return; }
  const re = new RegExp(fold(search.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'g'); let any = false;
  $('#qCount').textContent = '…';
  for (const pg of pages) {
    if (!pg.src) continue;
    let r; try { r = await pageText(pg); } catch (e) { if (run !== search.run) return; continue; }
    if (run !== search.run || srcs !== S.sources) return;
    const { text, offs } = r;
    if (text.trim()) any = true; let m; re.lastIndex = 0;
    while ((m = re.exec(text))) {
      const p = m.index, e = p + m[0].length, items = offs.filter(o => o[0] < e && o[1] > p).map(o => o[2]);
      search.hits.push({ uid: pg.uid, items });
      if (search.hits.length > 2000) break;
    }
  }
  $('#qCount').textContent = search.hits.length ? `1/${search.hits.length}` : 'Nada';
  if (!any) toast('Este PDF não tem texto para pesquisar. Deve ser uma digitalização (imagem).', 5000);
  if (search.hits.length) { const c = currentIndex(), k = search.hits.findIndex(x => pages.findIndex(q => q.uid === x.uid) >= c); gotoHit(k < 0 ? 0 : k); }
  $$('.pg', pagesEl).forEach(applySearchMarks);
}
function applySearchMarks(d) {
  if (!d._tdivs) return;
  d._tdivs.forEach(s => s.classList.remove('hit', 'cur'));
  search.hits.forEach((h2, n) => {
    if (h2.uid !== d.dataset.uid) return;
    h2.items.forEach(k => d._tdivs[k] && d._tdivs[k].classList.add(n === search.cur ? 'cur' : 'hit'));
  });
}
function gotoHit(n) {
  if (!search.hits.length) return;
  search.cur = (n + search.hits.length) % search.hits.length;
  const hit = search.hits[search.cur];
  $('#qCount').textContent = `${search.cur + 1}/${search.hits.length}`;
  const pg = pageByUid(hit.uid); const i = S.pages.indexOf(pg);
  $$('.pg', pagesEl).forEach(applySearchMarks);
  const d = pageEl(pg), sp = d._tdivs && d._tdivs[hit.items[0]];
  if (sp) { const r = sp.getBoundingClientRect(), vr = viewer.getBoundingClientRect(); viewer.scrollBy({ top: r.top - vr.top - vr.height * .35, behavior: 'smooth' }); }
  else scrollToPage(i);
}
function openSearch() {
  $('#searchbar').hidden = false; const i = $('#qInput'); i.focus(); i.select();
}
function closeSearch() { $('#searchbar').hidden = true; runSearch(''); }
$('#qInput').addEventListener('input', (() => { let t; return e => { clearTimeout(t); t = setTimeout(() => runSearch(e.target.value), 250); }; })());
$('#qInput').addEventListener('keydown', e => { if (e.key === 'Enter') gotoHit(search.cur + (e.shiftKey ? -1 : 1)); });
$('#qNext').onclick = () => gotoHit(search.cur + 1);
$('#qPrev').onclick = () => gotoHit(search.cur - 1);
$('#qClose').onclick = closeSearch;

/* ===== Índice (marcadores) ===== */
async function openOutline() {
  const first = S.pages.find(p => p.src); if (!first) return toast('Este documento não tem índice.');
  const src = S.sources.get(first.src);
  const out = await src.doc.getOutline();
  if (!out || !out.length) return toast('Este PDF não possui marcadores.');
  openSheet('Índice', b => {
    const build = (items) => h('ul', { class: 'ol' }, items.map(o => h('li', {},
      h('button', { onclick: async () => { await gotoDest(src, o.dest); closeSheets(); } }, o.title || '(sem título)'),
      o.items && o.items.length ? build(o.items) : null)));
    b.append(build(out));
  });
}
async function gotoDest(src, dest) {
  try {
    const d = typeof dest === 'string' ? await src.doc.getDestination(dest) : dest;
    const ref = d && d[0]; const idx = typeof ref === 'object' ? await src.doc.getPageIndex(ref) : ref;
    const i = S.pages.findIndex(p => p.src === src.id && p.idx === idx);
    if (i >= 0) scrollToPage(i);
  } catch (e) { }
}

/* ===== Formulários ===== */
async function buildForms(d, pg, page) {
  const fm = $('.fm', d); fm.textContent = ''; d._fk = (pg.r0 + pg.u) % 360;
  let anns = []; try { anns = await page.getAnnotations({ intent: 'display' }); } catch (e) { }
  const vp = d._vpb || page.getViewport({ scale: 1, rotation: pg.r0 });
  const vals = (S.form[pg.src] = S.form[pg.src] || {});
  for (const a of anns) {
    if (a.subtype !== 'Widget' || !a.fieldName || a.readOnly) continue;
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect);
    const [ax, ay] = b2v(pg, Math.min(x1, x2), Math.min(y1, y2)), [bx, by] = b2v(pg, Math.max(x1, x2), Math.max(y1, y2));
    const r = normRect(ax, ay, bx, by);
    const pos = { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' };
    const name = a.fieldName; let el;
    if (a.fieldType === 'Tx') {
      el = a.multiLine ? h('textarea', { class: 'f' }) : h('input', { class: 'f', type: 'text' });
      if (a.maxLen) el.maxLength = a.maxLen;
      if (!(name in vals)) vals[name] = a.fieldValue || '';
      el.value = vals[name]; el.addEventListener('input', () => { vals[name] = el.value; markDirty(); S.formTouched[pg.src] = true; });
      el.style.fontSize = Math.max(8, Math.min(14, r.h * .7)) + 'px';
    } else if (a.fieldType === 'Btn' && a.checkBox) {
      el = h('input', { class: 'f', type: 'checkbox' });
      if (!(name in vals)) vals[name] = !!a.fieldValue && a.fieldValue !== 'Off';
      el.checked = !!vals[name]; el.addEventListener('change', () => { vals[name] = el.checked; markDirty(); S.formTouched[pg.src] = true; });
    } else if (a.fieldType === 'Btn' && a.radioButton) {
      el = h('input', { class: 'f', type: 'radio', name: pg.uid + name });
      if (!(name in vals)) vals[name] = a.fieldValue && a.fieldValue !== 'Off' ? a.fieldValue : '';
      el.checked = vals[name] === a.buttonValue; el.addEventListener('change', () => { if (el.checked) { vals[name] = a.buttonValue; markDirty(); S.formTouched[pg.src] = true; } });
    } else if (a.fieldType === 'Ch') {
      el = h('select', { class: 'f' }, (a.options || []).map(o => h('option', { value: o.exportValue }, o.displayValue)));
      if (!(name in vals)) vals[name] = Array.isArray(a.fieldValue) ? a.fieldValue[0] : (a.fieldValue || '');
      el.value = vals[name]; el.addEventListener('change', () => { vals[name] = el.value; markDirty(); S.formTouched[pg.src] = true; });
    } else continue;
    Object.assign(el.style, { position: 'absolute', ...pos });
    fm.append(el);
  }
}
