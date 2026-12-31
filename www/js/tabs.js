'use strict';
/* ===== Abas de documentos =====
   Cada aba guarda uma "fotografia" do estado do documento (S). A aba ativa vive em S;
   as demais ficam estacionadas em tab.st e voltam para S quando selecionadas. */
const MAX_TABS = 8;
const DOC_FIELDS = ['sources', 'pages', 'assets', 'zoom', 'undo', 'redo', 'name', 'form', 'formTouched', 'wm', 'hf', 'meta', 'dirty', 'tab'];
const tabs = [];            // {id, key, name, st}
let curTab = null;          // aba ativa (o estado dela está em S)

function resetDoc() {
  Object.assign(S, { sources: new Map(), pages: [], assets: {}, zoom: 1, undo: [], redo: [], name: 'documento.pdf',
    form: {}, formTouched: {}, wm: null, hf: HF0(), meta: {}, dirty: false, sel: null, tool: null, tab: 'view' });
}
function parkTab(t) {
  if (S.tool) setTool(S.tool);
  deselect(); closeSearch();
  const st = {}; DOC_FIELDS.forEach(k => st[k] = S[k]);
  st.scroll = $('#editor').hidden ? (t.scroll || 0) : viewer.scrollTop; t.name = S.name; t.st = st;
  S.sel = null; S.tool = null;
}
function loadTab(t, show = true) {
  const st = t.st; t.st = null; t.ts = Date.now();
  DOC_FIELDS.forEach(k => S[k] = st[k]);
  S.sel = null; S.tool = null; S.rev++;
  t.scroll = st.scroll || 0; if (show) showEditor();
  $('#ctx').hidden = true; $('#docName').textContent = S.name; updateUndoUi();
  pagesEl.style.setProperty('--iz', 1 / S.zoom);
  buildViewer(); setTab(S.tab || 'view', false);
  requestAnimationFrame(() => { viewer.scrollTop = st.scroll || 0; updateBadge(); });
}
function destroyDoc(sources) { sources.forEach(s => { try { s.doc.destroy(); } catch (e) { } }); sources.clear(); }

/* Abre um documento novo numa aba. loader() devolve {pages, name, key?, id?, state?}; os PDFs lidos entram em S.sources.
   As aberturas entram em fila: duas ao mesmo tempo misturariam os documentos. */
let openQ = Promise.resolve();
function openAsTab(loader, preKey) { const r = openQ.then(() => _openAsTab(loader, preKey)); openQ = r.catch(() => { }); return r; }
async function _openAsTab(loader, preKey) {
  const hit = preKey && tabs.find(t => t.key === preKey);
  if (hit) { toast('Este PDF já está aberto.'); activateTab(hit); return; }
  if (tabs.length >= MAX_TABS) { toast('Limite de ' + MAX_TABS + ' abas. Feche alguma para abrir outro PDF.', 4500); return; }
  await fontsReady;
  const prev = curTab, wasHome = $('#editor').hidden;
  if (prev) { await persistTab(prev); parkTab(prev); }
  curTab = null; resetDoc();
  try {
    const r = await loader(), key = r.key || preKey || null, dup = key && tabs.find(t => t.key === key);
    if (dup) { destroyDoc(S.sources); resetDoc(); toast('Este PDF já está aberto.'); activateTab(dup); return; }
    let state = r.state || null;
    if (key && !r.id) state = await takeOver(key);
    const t = { id: r.id || uid(), key, name: r.name, st: null, ts: Date.now(), page: state && state.page || 0 };
    tabs.push(t); curTab = t;
    await openDocument(r.pages, r.name, state);
    applyAwake(); renderTabs(); schedulePersist(300);
  } catch (e) {
    destroyDoc(S.sources); resetDoc(); curTab = prev;
    if (prev) loadTab(prev, !wasHome); else showHome();
    renderTabs(); throw e;
  }
}
/* o mesmo arquivo foi aberto de novo pelo seletor: volta à página em que estava e troca o registro antigo (se não tinha alterações) */
async function takeOver(key) {
  if (!storeOn()) return null;
  const old = (await allDocs()).find(d => d.key === key && !d.dirty); if (!old) return null;
  try { await dbDo('docs', 'readwrite', o => o.delete(old.id)); } catch (e) { } return { page: old.page };
}
function activateTab(t) {
  if (t === curTab) { t.ts = Date.now(); const wasHome = $('#editor').hidden; showEditor(); if (wasHome && t.scroll) viewer.scrollTop = t.scroll; updateBadge(); renderTabs(); schedulePersist(); return; }
  if (curTab) { persistTab(curTab); parkTab(curTab); }
  curTab = t; loadTab(t); renderTabs(); schedulePersist();
}
function showEditor() { $('#home').hidden = true; $('#editor').hidden = false; applyAwake(); }
function showHome() {
  if (curTab && !$('#editor').hidden) { curTab.page = currentIndex(); curTab.scroll = viewer.scrollTop; persistTab(curTab); }
  $('#editor').hidden = true; $('#home').hidden = false; renderHomeTabs(); renderRecents(); applyAwake();
}
/** Mantém a tela ligada só com um documento à vista. */
function applyAwake() { const np = updNP(); if (updNative() && np && np.keepAwake) np.keepAwake({ on: CFG.awake && !$('#editor').hidden }).catch(() => { }); }
async function closeTab(t) {
  const dirty = t === curTab ? S.dirty : (t.st && t.st.dirty);
  if (dirty && !(await confirmBox('Fechar aba', '“' + t.name + '” tem alterações não salvas. Deseja descartá-las?', 'Descartar'))) return;
  if (!tabs.includes(t)) return;
  const i = tabs.indexOf(t), atHome = $('#editor').hidden;
  if (!dirty) persistTab(t);
  if (t === curTab) {
    parkTab(t); const src = t.st.sources; resetDoc(); tabs.splice(i, 1); curTab = null;
    forgetTab(t, dirty); destroyDoc(src);
    thumbCache.clear(); search.cache.clear(); pagesEl.textContent = ''; $('#ctx').hidden = true;
    const next = tabs[Math.min(i, tabs.length - 1)];
    if (next) { curTab = next; loadTab(next, !atHome); } else showHome();
  } else { tabs.splice(i, 1); forgetTab(t, dirty); destroyDoc(t.st.sources); }
  renderTabs(); renderHomeTabs();
}

/* ----- barra de abas e lista na tela inicial ----- */
function renderTabs() {
  const bar = $('#doctabs'); if (!bar) return; bar.textContent = '';
  tabs.forEach(t => {
    const act = t === curTab, dirty = act ? S.dirty : (t.st && t.st.dirty), name = act ? S.name : t.name;
    const el = h('div', { class: 'dtab' + (act ? ' on' : ''), role: 'tab', 'aria-selected': act ? 'true' : 'false', title: name, onclick: () => activateTab(t) },
      h('span', { class: 'dn' }, name), h('i', { class: 'dd', hidden: !dirty }),
      h('button', { class: 'dx', 'aria-label': 'Fechar ' + name, onclick: e => { e.stopPropagation(); closeTab(t); } }, ic('x')));
    el._t = t; bar.append(el);
  });
  bar.append(h('button', { class: 'dplus', 'aria-label': 'Abrir outro PDF', onclick: showHome }, ic('plus')));
  refreshIcons();
  const on = bar.querySelector('.dtab.on'); if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
function renderHomeTabs() {
  const box = $('#hTabs'); if (!box) return; box.textContent = '';
  box.hidden = !tabs.length; if (!tabs.length) return;
  box.append(h('h2', {}, 'Abertos (' + tabs.length + ')'));
  tabs.forEach(t => {
    const act = t === curTab, dirty = act ? S.dirty : (t.st && t.st.dirty), name = act ? S.name : t.name;
    box.append(h('div', { class: 'htab' + (act ? ' on' : '') },
      h('button', { class: 'ht-main', onclick: () => activateTab(t) }, ic('file-text'), h('span', {}, name), h('i', { class: 'dd', hidden: !dirty })),
      h('button', { class: 'ib sm', 'aria-label': 'Fechar ' + name, onclick: () => closeTab(t) }, ic('x'))));
  });
  refreshIcons();
}
/* mantém o ponto de "não salvo" e o nome em dia sem depender de cada ponto onde S.dirty muda */
let tabSig = '';
setInterval(() => {
  const sig = tabs.map(t => (t === curTab ? S.dirty : (t.st && t.st.dirty)) + '|' + (t === curTab ? S.name : t.name)).join(';');
  if (sig !== tabSig) { tabSig = sig; renderTabs(); renderHomeTabs(); }
}, 600);
