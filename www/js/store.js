'use strict';
/* ===== Sessão e arquivos recentes =====
   Guarda no próprio aparelho (IndexedDB) uma cópia dos PDFs abertos e o que foi alterado neles.
   É isso que permite abrir o app no último arquivo e recuperar alterações se o Android encerrar o app. */
const MAX_RECENTS = 10, MAX_STORE = 300 * 1048576;
let _db = null;
function db() {
  return _db || (_db = new Promise((res, rej) => {
    const r = indexedDB.open('nextpdf', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('src', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
async function dbDo(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => rej(t.error); });
}
const storeOn = () => CFG.recents || CFG.start !== 'home';
const allDocs = async () => { try { return (await dbDo('docs', 'readonly', s => s.getAll())).sort((a, b) => b.ts - a.ts); } catch (e) { return []; } };
const getDoc = id => dbDo('docs', 'readonly', s => s.get(id));

/* ----- gravação da aba ativa ----- */
const savedSrc = new Set();
let pTimer = 0, pChain = Promise.resolve();
function schedulePersist(ms = 1200) { clearTimeout(pTimer); pTimer = setTimeout(() => persistTab(curTab), ms); }
/** Grava o estado da aba. A fotografia é tirada na hora; a escrita entra numa fila. */
function persistTab(t) {
  if (!t || !storeOn()) return pChain;
  const st = t === curTab ? S : t.st; if (!st || !st.pages.length) return pChain;
  const ids = [...new Set(st.pages.map(p => p.src).filter(Boolean))], used = new Set(st.pages.flatMap(p => p.items.map(i => i.a).filter(Boolean)));
  const rec = { id: t.id, key: t.key || null, name: st.name, ts: t.ts || Date.now(), n: st.pages.length, dirty: !!st.dirty, open: tabs.includes(t), ord: tabs.indexOf(t), src: ids,
    page: t === curTab && !$('#editor').hidden ? currentIndex() : (t.page || 0),
    state: JSON.stringify({ pages: st.pages, form: st.form, formTouched: st.formTouched, wm: st.wm, hf: st.hf, meta: st.meta, assets: Object.fromEntries(Object.entries(st.assets).filter(([k]) => used.has(k))) }) };
  t.page = rec.page;
  const srcs = ids.filter(i => !savedSrc.has(i)).map(i => st.sources.get(i)).filter(Boolean).map(s => ({ id: s.id, name: s.name, bytes: s.bytes }));
  pChain = pChain.then(async () => {
    if (t.gone) return;
    for (const s of srcs) { await dbDo('src', 'readwrite', o => o.put(s)); savedSrc.add(s.id); }
    await dbDo('docs', 'readwrite', o => o.put(rec));
  }).catch(e => console.warn('gravar sessão', e));
  return pChain;
}
let pRev = -1, pTab = null;
setInterval(() => { if (curTab && (S.rev !== pRev || curTab !== pTab)) { pRev = S.rev; pTab = curTab; schedulePersist(400); } }, 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && curTab) { clearTimeout(pTimer); persistTab(curTab); } });

/** Ao fechar a aba: vira recente, ou sai do armazenamento. */
function forgetTab(t, discarded) {
  pChain = pChain.then(async () => {
    t.gone = true; const r = await getDoc(t.id); if (!r) return;
    const single = r.key && r.src.length >= 1;
    if (!CFG.recents || (discarded && !single)) await dbDo('docs', 'readwrite', o => o.delete(t.id));
    else {
      r.open = false; r.ts = Date.now();
      if (discarded) { r.src = r.src.slice(0, 1); r.state = null; r.dirty = false; }   // volta a ser o arquivo original
      await dbDo('docs', 'readwrite', o => o.put(r));
    }
    await prune(); renderRecents();
  }).catch(e => console.warn(e));
  return pChain;
}
async function deleteDoc(id) { await dbDo('docs', 'readwrite', o => o.delete(id)); await prune(); }
/** Mantém os recentes no limite e apaga os PDFs que nenhum documento usa mais. */
async function prune() {
  const openIds = new Set(tabs.map(t => t.id)), docs = await allDocs(), closed = docs.filter(d => !openIds.has(d.id));
  const metas = new Map(); await dbDo('src', 'readonly', s => { s.openCursor().onsuccess = e => { const c = e.target.result; if (c) { metas.set(c.key, c.value.bytes.length); c.continue(); } }; });
  const size = l => { const u = new Set(l.flatMap(d => d.src)); return [...u].reduce((a, i) => a + (metas.get(i) || 0), 0); };
  let keep = docs.slice();
  for (const d of closed.reverse()) { const left = keep.filter(x => !openIds.has(x.id)); if (left.length > MAX_RECENTS || (size(keep) > MAX_STORE && !d.dirty)) { keep = keep.filter(x => x !== d); await dbDo('docs', 'readwrite', o => o.delete(d.id)); } }
  const used = new Set(keep.flatMap(d => d.src)); tabs.forEach(t => (t === curTab ? S.sources : t.st.sources).forEach((v, k) => used.add(k)));
  for (const id of metas.keys()) if (!used.has(id)) { await dbDo('src', 'readwrite', o => o.delete(id)); savedSrc.delete(id); }
}
async function storeUsage() {
  let n = 0; try { await dbDo('src', 'readonly', s => { s.openCursor().onsuccess = e => { const c = e.target.result; if (c) { n += c.value.bytes.length; c.continue(); } }; }); } catch (e) { } return n;
}
async function clearRecents() {
  const openIds = new Set(tabs.map(t => t.id));
  for (const d of await allDocs()) if (!openIds.has(d.id)) await dbDo('docs', 'readwrite', o => o.delete(d.id));
  await prune(); renderRecents();
}

/* ----- reabrir ----- */
async function openStored(rec) {
  await openAsTab(async () => {
    for (const id of rec.src) {
      const s = await dbDo('src', 'readonly', o => o.get(id)); if (!s) throw new Error('A cópia de “' + rec.name + '” não está mais guardada no aparelho.');
      await addSourceBytes(s.bytes, s.name, s.id); savedSrc.add(s.id);
    }
    const st = rec.state ? JSON.parse(rec.state) : null;
    return { id: rec.id, key: rec.key, name: rec.name, pages: st ? st.pages : await pageRecords(rec.src[0]), state: { ...(st || {}), dirty: rec.dirty, page: rec.page } };
  });
}
async function restoreSession() {
  const docs = storeOn() ? await allDocs() : []; renderRecents();
  if (!docs.length || CFG.start === 'home') return;
  const list = CFG.start === 'last' ? docs.slice(0, 1) : docs.filter(d => d.open).sort((a, b) => a.ord - b.ord).slice(0, MAX_TABS);
  if (!list.length) return;
  const last = list.reduce((a, b) => (b.ts > a.ts ? b : a));
  for (const d of list) { try { await busy('Abrindo ' + d.name + '…', () => openStored(d)); } catch (e) { console.warn(e); toast(e.message || 'Não foi possível reabrir ' + d.name + '.', 4500); } }
  const t = tabs.find(x => x.id === last.id); if (t && t !== curTab) activateTab(t);
}

/* ----- lista na tela inicial ----- */
async function renderRecents() {
  const box = $('#hRecents'); if (!box) return;
  const openIds = new Set(tabs.map(t => t.id)), list = CFG.recents ? (await allDocs()).filter(d => !openIds.has(d.id)).slice(0, MAX_RECENTS) : [];
  box.textContent = ''; box.hidden = !list.length; if (!list.length) return;
  box.append(h('h2', {}, 'Recentes'));
  for (const d of list) box.append(h('div', { class: 'htab' },
    h('button', { class: 'ht-main', onclick: () => guard('Abrindo PDF…', () => openStored(d)) }, ic('history'),
      h('span', {}, d.name, h('small', {}, `${d.n} página${d.n === 1 ? '' : 's'} · ${new Date(d.ts).toLocaleDateString('pt-BR')}${d.dirty ? ' · com alterações não salvas' : ''}`)), h('i', { class: 'dd', hidden: !d.dirty })),
    h('button', { class: 'ib sm', 'aria-label': 'Tirar ' + d.name + ' dos recentes', onclick: async () => {
      if (d.dirty && !(await confirmBox('Tirar dos recentes', '“' + d.name + '” tem alterações não salvas, que serão perdidas.', 'Tirar'))) return;
      await deleteDoc(d.id); renderRecents(); } }, ic('x'))));
  refreshIcons();
}
