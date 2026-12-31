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

/* ===== Preferências (tela Configurações) ===== */
const CFG_KEY = 'nextpdf.cfg';
const CFG_DEF = {
  start: 'home',            // home | last | tabs
  splash: true, recents: true,
  zoom: 'width',            // width | page | 100
  night: false, awake: false,
  snap: true, unit: 'mm', outline: true, remember: true,
  font: 'Helvetica', fs: 14,
  save: 'ask',              // ask | device | share
  suffix: '_editado', author: '', redact: false,
  tools: null
};
const CFG = (() => { try { return Object.assign({}, CFG_DEF, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch (e) { return Object.assign({}, CFG_DEF); } })();
function saveCfg() { try { localStorage.setItem(CFG_KEY, JSON.stringify(CFG)); } catch (e) { } }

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
  night: CFG.night, theme: 'auto', tab: 'view',
  rev: 0                // cresce a cada alteração do documento
};
if (CFG.remember && CFG.tools) Object.assign(S, CFG.tools); else S.fs = CFG.fs;
/** Marca o documento como alterado (ponto na aba + gravação automática). */
function markDirty() { S.dirty = true; S.rev++; }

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
const sheets = [];   // janelas abertas, da mais antiga à mais recente
function openSheet(title, build, opts = {}) {
  const back = h('div', { class: 'sheet-back' + (opts.dock ? ' dock' : '') });
  const panel = h('div', { class: 'sheet' + (opts.full ? ' full' : '') });
  let closed = false;
  const close = () => { if (closed) return; closed = true; const i = sheets.indexOf(api); if (i >= 0) sheets.splice(i, 1); back.remove(); opts.onclose && opts.onclose(); };
  const head = h('div', { class: 'sheet-h' }, h('b', {}, title),
    h('button', { class: 'ib', 'aria-label': 'Fechar', onclick: close }, ic('x')));
  const body = h('div', { class: 'sheet-b' });
  panel.append(head, body); back.append(panel);
  back.addEventListener('click', e => { if (e.target === back && !opts.sticky) close(); });
  $('#sheet-root').append(back);
  const api = { close, body, panel, head, back };
  sheets.push(api);
  build(body, close, api);
  refreshIcons();
  return api;
}
function closeSheets() { [...sheets].reverse().forEach(s => s.close()); }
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
  /* Android: grava o arquivo em cache e, conforme a preferência, salva numa pasta ou abre o compartilhar */
  const CP = window.Capacitor && window.Capacitor.Plugins;
  if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() && CP && CP.Filesystem && CP.Share) {
    try {
      const np = CP.NextPdf, canDev = !!(np && np.saveAs);
      const how = !canDev ? 'share' : CFG.save === 'ask' ? await askSaveMode(name) : CFG.save;
      if (!how) return false;
      const path = 'saida/' + name, uri = await busy('Preparando arquivo…', () => writeCache(CP.Filesystem, path, blob));
      if (how === 'device') {
        const r = await np.saveAs({ path: uri, name, mime: blob.type || mime || 'application/pdf' });
        if (!r || !r.saved) return false;
        toast('Arquivo salvo: ' + (r.name || name)); return true;
      }
      await CP.Share.share({ title: name, files: [uri], dialogTitle: 'Enviar ' + name });
      toast('Arquivo enviado: ' + name);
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

/** Grava um Blob no cache em blocos (não estoura a memória com PDFs grandes). */
async function writeCache(FS, path, blob) {
  const STEP = 3 * 262144; let uri = '';   // múltiplo de 3: cada bloco é um base64 completo
  const b64 = part => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(part); });
  for (let p = 0; p === 0 || p < blob.size; p += STEP) {
    const data = await b64(blob.slice(p, p + STEP));
    if (p === 0) uri = (await FS.writeFile({ path, data, directory: 'CACHE', recursive: true })).uri;
    else await FS.appendFile({ path, data, directory: 'CACHE' });
  }
  return uri;
}
function askSaveMode(name) {
  return new Promise(res => {
    let v = null;
    openSheet('Salvar', (b, close) => {
      const go = m => () => { v = m; close(); };
      b.append(h('p', { class: 'hint', style: { margin: '0 0 8px' } }, name), h('div', { class: 'list' },
        h('button', { class: 'li', onclick: go('device') }, ic('folder-down'), h('span', {}, 'Salvar no aparelho', h('small', {}, 'Você escolhe a pasta e o nome'))),
        h('button', { class: 'li', onclick: go('share') }, ic('share-2'), h('span', {}, 'Compartilhar', h('small', {}, 'WhatsApp, e-mail, Drive e outros')))),
        h('p', { class: 'hint' }, 'Para não perguntar toda vez, defina o padrão em Configurações.'));
    }, { onclose: () => res(v) });
  });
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
  S.redo.length = 0; markDirty(); updateUndoUi();
}
function updateUndoUi() {
  const u = $('#bUndo'), r = $('#bRedo'); if (u) u.disabled = !S.undo.length; if (r) r.disabled = !S.redo.length; if (u && r) u.hidden = r.hidden = !S.undo.length && !S.redo.length;
}
function undo() {
  if (!S.undo.length) return;
  S.redo.push(snap()); applyState(S.undo.pop()); markDirty(); updateUndoUi();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(snap()); applyState(S.redo.pop()); markDirty(); updateUndoUi();
}
/** Executa uma mudança registrando um ponto de desfazer. */
function mutate(fn) { const pre = snap(); fn(); pushUndo(pre); }

/* ===== Texto: fontes e quebra de linha (compartilhado entre tela e exportação) ===== */
const FONTS = {
  Helvetica: { css: '"NN Sans", Helvetica, Arial, "Liberation Sans", sans-serif', a: .905, d: .212 },
  Times: { css: '"NN Serif", "Times New Roman", Times, "Liberation Serif", serif', a: .891, d: .216 },
  Courier: { css: '"NN Mono", "Courier New", Courier, "Liberation Mono", monospace', a: .833, d: .300 }
};
const LH = 1.2, PAD = 2;
/* As fontes NN têm as mesmas medidas das fontes padrão do PDF: o que aparece na tela é o que sai no arquivo. */
const fontsReady = Promise.all(['Sans', 'Serif', 'Mono'].flatMap(f => ['', 'bold ', 'italic ', 'italic bold '].map(s => document.fonts.load(s + '12px "NN ' + f + '"').catch(() => { }))));
const _mctx = document.createElement('canvas').getContext('2d');
try { _mctx.fontKerning = 'none'; } catch (e) { }
function measure(str, it) {
  _mctx.font = `${it.i ? 'italic ' : ''}${it.b ? 'bold ' : ''}${it.s}px ${FONTS[it.f || 'Helvetica'].css}`;
  return _mctx.measureText(str).width * (it.hs || 1);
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
/** Refaz as linhas do texto mantendo parado o canto superior esquerdo, mesmo com o texto girado. */
function relayout(it) {
  if (!it.rot) return layoutText(it);
  const tl = localPt(it, -.5, -.5); layoutText(it);
  const [dx, dy] = rotVec(it.w / 2, it.h / 2, it.rot);
  it.x = tl[0] + dx - it.w / 2; it.y = tl[1] + dy - it.h / 2; return it;
}
/* Giro em graus, sentido horário, em torno do centro do item (espaço base, y para baixo) */
function rotVec(dx, dy, deg) { const a = (deg || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [dx * c - dy * s, dx * s + dy * c]; }
/** Ponto do item em coordenadas da página; fx e fy vão de -0.5 a 0.5. */
function localPt(it, fx, fy) { const [dx, dy] = rotVec(fx * it.w, fy * it.h, it.rot); return [it.x + it.w / 2 + dx, it.y + it.h / 2 + dy]; }
function baselineOffset(it) { const f = FONTS[it.f || 'Helvetica']; return PAD + (LH - (f.a + f.d)) / 2 * it.s + f.a * it.s; }
const WIN_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const inWinAnsi = ch => { const c = ch.codePointAt(0); return c < 256 || WIN_EXTRA.includes(ch); };
