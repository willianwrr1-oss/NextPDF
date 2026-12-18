'use strict';
/* ===== Utilidades, estado global, janelas (sheets), avisos ===== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k in props || {}) {
    const v = props[k];
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(c));
  }
  return e;
}
const ic = (name) => { const i = document.createElement('i'); i.dataset.lucide = name; return i; };
function refreshIcons() { try { lucide.createIcons(); } catch (e) { /* sem ícones */ } }

const PALETTE = ['#111111', '#e5322d', '#f59e0b', '#16a34a', '#2563eb', '#7c3aed', '#ffffff'];
const HL_PALETTE = ['#ffe14d', '#7ee787', '#6fd3ff', '#ff9ecb', '#ffb86b'];

/* ===== Estado ===== */
const S = {
  sources: new Map(),   // id -> {id,name,bytes,doc}
  pages: [],            // {uid,src,idx,r0,u,bw,bh,items[],blank}
  assets: {},           // id -> dataURL
  zoom: 1, tool: null, sel: null,
  undo: [], redo: [],
  name: 'documento.pdf',
  color: '#e5322d', hlColor: '#ffe14d', lw: 3, fs: 14,
  form: {}, formTouched: {},   // srcId -> {campo: valor}
  wm: null,             // marca d'água
  hf: null,
  meta: {},
  night: false, theme: 'auto', tab: 'view'
};

const HF0 = () => ({ header: '', hAlign: 'center', footer: '', fAlign: 'center', num: 'none', nPos: 'right', size: 10 });
S.hf = HF0();

/* ===== Toast / ocupado ===== */
let toastT;
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}
async function busy(msg, fn) {
  $('#busyMsg').textContent = msg || 'Processando…'; $('#busy').hidden = false;
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
  try { return await fn(); }
  finally { $('#busy').hidden = true; }
}

/* ===== Sheets ===== */
function openSheet(title, build, opts = {}) {
  const back = h('div', { class: 'sheet-back' });
  const panel = h('div', { class: 'sheet' + (opts.full ? ' full' : '') });
  const close = () => { back.remove(); opts.onclose && opts.onclose(); };
  const head = h('div', { class: 'sheet-h' }, h('b', {}, title),
    h('button', { class: 'ib', 'aria-label': 'Fechar', onclick: close }, ic('x')));
  const body = h('div', { class: 'sheet-b' });
  panel.append(head, body); back.append(panel);
  back.addEventListener('click', e => { if (e.target === back && !opts.sticky) close(); });
  $('#sheet-root').append(back);
  const api = { close, body, panel, head, back };
  build(body, close, api);
  refreshIcons();
  return api;
}
function sheetFooter(api, ...btns) {
  const f = h('div', { class: 'sheet-f' }, ...btns);
  api.panel.append(f); return f;
}
function askText(title, { label = '', value = '', placeholder = '', ok = 'OK', multiline = false, type = 'text' } = {}) {
  return new Promise(res => {
    let done = false;
    const finish = v => { if (done) return; done = true; res(v); };
    openSheet(title, (b, close, api) => {
      const inp = multiline ? h('textarea', { placeholder }) : h('input', { type, placeholder });
      inp.value = value;
      b.append(h('label', { class: 'fld' }, label ? h('span', {}, label) : null, inp));
      const go = () => { finish(inp.value); close(); };
      if (!multiline) inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      sheetFooter(api, h('button', { class: 'btn', onclick: () => { finish(null); close(); } }, 'Cancelar'),
        h('button', { class: 'btn primary', onclick: go }, ok));
      setTimeout(() => { inp.focus(); inp.select && inp.select(); }, 60);
    }, { onclose: () => finish(null) });
  });
}
function confirmBox(title, msg, ok = 'Confirmar') {
  return new Promise(res => {
    let done = false; const finish = v => { if (!done) { done = true; res(v); } };
    openSheet(title, (b, close, api) => {
      b.append(h('p', { style: { margin: 0 } }, msg));
      sheetFooter(api, h('button', { class: 'btn', onclick: () => { finish(false); close(); } }, 'Cancelar'),
        h('button', { class: 'btn primary', onclick: () => { finish(true); close(); } }, ok));
    }, { onclose: () => finish(false) });
  });
}

/* ===== Selecionar arquivos ===== */
function pickFiles(accept, multiple = false) {
  return new Promise(res => {
    const i = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    document.body.append(i);
    i.addEventListener('change', () => { res([...i.files]); setTimeout(() => i.remove(), 500); });
    i.addEventListener('cancel', () => { res([]); i.remove(); });
    i.click();
  });
}

/* ===== Salvar arquivo ===== */
async function saveFile(name, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  let dl = null;
  try { if (window.claude && claude.use) dl = await claude.use('downloads'); } catch (e) { dl = null; }
  if (dl) {
    try { await dl.save({ filename: name, data: blob }); toast('Arquivo salvo: ' + name); return true; }
    catch (e) {
      if (e && e.code === 'declined') return false;
      if (e && e.code === 'host_unavailable') { toast('Este aplicativo não consegue salvar arquivos aqui. Abra no navegador.', 4500); return false; }
      /* outros erros: cai no download comum */
    }
  }
  /* Android (Capacitor): grava em cache e abre o menu de compartilhar (Salvar em Arquivos, Drive, WhatsApp…) */
  const CP = window.Capacitor && window.Capacitor.Plugins;
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && CP && CP.Filesystem && CP.Share) {
    try {
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
      const w = await CP.Filesystem.writeFile({ path: name, data: b64, directory: 'CACHE' });
      await CP.Share.share({ title: name, files: [w.uri], dialogTitle: 'Salvar ou enviar ' + name });
      toast('Arquivo pronto: ' + name);
      return true;
    } catch (e) {
      if (e && /cancel/i.test(String(e.message || e))) return false;
      toast('Não foi possível salvar: ' + (e && e.message || e), 5000); return false;
    }
  }
  const a = h('a', { href: URL.createObjectURL(blob), download: name, style: { display: 'none' } });
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  toast('Arquivo gerado: ' + name);
  return true;
}

/* ===== Popover de cor ===== */
function colorPop(anchor, current, cb, palette = PALETTE) {
  const root = $('#pop-root'); root.textContent = '';
  const r = anchor.getBoundingClientRect();
  const pop = h('div', { class: 'pop' });
  const close = () => { root.textContent = ''; document.removeEventListener('pointerdown', away, true); };
  const away = e => { if (!pop.contains(e.target)) close(); };
  palette.forEach(c => pop.append(h('button', { class: 'swatch' + (c.toLowerCase() === (current || '').toLowerCase() ? ' on' : ''), style: { background: c }, 'aria-label': c, onclick: () => { cb(c); close(); } })));
  const ci = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(current || '') ? current : '#000000' });
  ci.addEventListener('input', () => cb(ci.value));
  ci.addEventListener('change', close);
  pop.append(ci);
  root.append(pop);
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = clamp(r.left + r.width / 2 - pw / 2, 8, innerWidth - pw - 8) + 'px';
  pop.style.top = clamp(r.top - ph - 10, 8, innerHeight - ph - 8) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
}

/* ===== Tema ===== */
function applyTheme() {
  const dark = S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
function cycleTheme() {
  S.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(); try { localStorage.setItem('pdfpro.theme', S.theme); } catch (e) { }
}

/* ===== Histórico (desfazer/refazer) ===== */
const snap = () => JSON.stringify(S.pages);
function pushUndo(pre) {
  S.undo.push(pre); if (S.undo.length > 60) S.undo.shift();
  S.redo.length = 0; S.dirty = true; updateUndoUi();
}
function updateUndoUi() {
  const u = $('#bUndo'), r = $('#bRedo'); if (u) u.disabled = !S.undo.length; if (r) r.disabled = !S.redo.length;
}
function undo() {
  if (!S.undo.length) return;
  S.redo.push(snap()); applyState(S.undo.pop()); updateUndoUi();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(snap()); applyState(S.redo.pop()); updateUndoUi();
}
/** Executa uma mudança registrando um ponto de desfazer. */
function mutate(fn) { const pre = snap(); fn(); pushUndo(pre); }

/* ===== Texto: fontes e quebra de linha (compartilhado entre tela e exportação) ===== */
const FONTS = {
  Helvetica: { css: 'Helvetica, Arial, "Liberation Sans", sans-serif', a: .905, d: .212 },
  Times: { css: '"Times New Roman", Times, "Liberation Serif", serif', a: .891, d: .216 },
  Courier: { css: '"Courier New", Courier, "Liberation Mono", monospace', a: .833, d: .300 }
};
const LH = 1.2, PAD = 2;
const _mctx = document.createElement('canvas').getContext('2d');
function measure(str, it) {
  _mctx.font = `${it.i ? 'italic ' : ''}${it.b ? 'bold ' : ''}${it.s}px ${FONTS[it.f || 'Helvetica'].css}`;
  return _mctx.measureText(str).width;
}
function layoutText(it) {
  const maxW = it.w - PAD * 2; const out = [];
  for (const para of String(it.text).split('\n')) {
    if (it.nw) { out.push(para); continue; }
    let cur = '';
    for (const word of para.split(' ')) {
      const test = cur ? cur + ' ' + word : word;
      if (cur && measure(test, it) > maxW) { out.push(cur); cur = word; } else cur = test;
      while (measure(cur, it) > maxW && cur.length > 1) { // palavra maior que a caixa
        let k = cur.length - 1; while (k > 1 && measure(cur.slice(0, k), it) > maxW) k--;
        out.push(cur.slice(0, k)); cur = cur.slice(k);
      }
    }
    out.push(cur);
  }
  it.lines = out;
  if (it.nw) {
    const mw = Math.max(...out.map(l => measure(l, it))) + PAD * 2;
    if (it.maxw && mw > it.maxw) { it.nw = false; it.w = it.maxw; return layoutText(it); }
    it.w = Math.max(it.minw || 20, mw);
  }
  it.h = out.length * it.s * LH + PAD * 2;
  return it;
}
function baselineOffset(it) { const f = FONTS[it.f || 'Helvetica']; return PAD + (LH - (f.a + f.d)) / 2 * it.s + f.a * it.s; }
const WIN_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const inWinAnsi = ch => { const c = ch.codePointAt(0); return c < 256 || WIN_EXTRA.includes(ch); };
