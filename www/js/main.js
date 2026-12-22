'use strict';
/* ===== Barras de ferramentas, abas, tela inicial e atalhos ===== */
const HINTS = {
  hl: 'Selecione o texto (pressione e arraste) e toque em Destacar.',
  ul: 'Selecione o texto e toque em Sublinhar.',
  st: 'Selecione o texto e toque em Riscar.',
  text: 'Toque na página para adicionar texto.',
  edittext: 'Toque no texto do PDF que deseja alterar.',
  white: 'Arraste sobre a área que deseja cobrir de branco.',
  form: 'Toque nos campos azuis para preencher.'
};
function tbBtn(icon, label, fn, tool, on) {
  const b = h('button', { class: 'tb' + (on ? ' on' : '') }, ic(icon), label);
  if (tool) { b.dataset.tool = tool; b.addEventListener('click', () => setTool(tool)); }
  else b.addEventListener('click', fn);
  return b;
}
function toggleNight() { S.night = !S.night; applyToolClass(); renderToolbar(); }
function curUids() { const p = curPage(); return new Set(p ? [p.uid] : []); }

const TABS = {
  view: () => [
    tbBtn('search', 'Buscar', openSearch), tbBtn('zoom-out', 'Reduzir', () => setZoom(S.zoom / 1.25)), tbBtn('zoom-in', 'Ampliar', () => setZoom(S.zoom * 1.25)),
    tbBtn('scan', 'Ajustar', () => fitWidth()), tbBtn('list-tree', 'Índice', openOutline), tbBtn('moon', 'Leitura noturna', toggleNight, null, S.night),
    tbBtn('layout-grid', 'Miniaturas', () => openOrganizer())],
  annot: () => [
    tbBtn('highlighter', 'Destacar', 0, 'hl'), tbBtn('underline', 'Sublinhar', 0, 'ul'), tbBtn('strikethrough', 'Riscar', 0, 'st'), tbBtn('pencil', 'Caneta', 0, 'pen'),
    tbBtn('square', 'Retângulo', 0, 'rect'), tbBtn('circle', 'Elipse', 0, 'ellipse'), tbBtn('minus', 'Linha', 0, 'line'), tbBtn('arrow-up-right', 'Seta', 0, 'arrow'),
    tbBtn('type', 'Texto', 0, 'text'), tbBtn('stamp', 'Carimbo', openStampSheet)],
  sign: () => [
    tbBtn('signature', 'Assinatura', () => openSignSheet('sign')), tbBtn('pen-line', 'Rubrica', () => openSignSheet('initials')),
    tbBtn('calendar', 'Data', addDate), tbBtn('type', 'Texto', 0, 'text'), tbBtn('check', 'Visto', () => addMark('check')), tbBtn('x', 'Cruz', () => addMark('cross')),
    tbBtn('stamp', 'Carimbo', openStampSheet)],
  edit: () => [
    tbBtn('text-cursor-input', 'Editar texto', 0, 'edittext'), tbBtn('type', 'Add texto', 0, 'text'), tbBtn('image-plus', 'Imagem', addImageFlow),
    tbBtn('eraser', 'Apagar área', 0, 'white'), tbBtn('form-input', 'Formulário', 0, 'form'), tbBtn('droplets', 'Marca d’água', openWatermark)],
  pages: () => [
    tbBtn('layout-grid', 'Organizar', () => openOrganizer(curPage() && curPage().uid)),
    tbBtn('rotate-cw', 'Girar', () => { rotatePages(curUids(), 90); }),
    tbBtn('file-plus-2', 'Inserir', () => insertMenu(currentIndex())),
    tbBtn('copy', 'Duplicar', () => duplicatePages(curUids())),
    tbBtn('trash-2', 'Excluir', async () => { if (S.pages.length < 2) return toast('O documento precisa ter ao menos uma página.'); if (await confirmBox('Excluir página', `Excluir a página ${currentIndex() + 1}?`, 'Excluir')) deletePages(curUids()); }),
    tbBtn('file-output', 'Extrair', openExtract)],
  more: () => [
    tbBtn('download', 'Salvar PDF', exportAndSave), tbBtn('combine', 'Mesclar PDF', () => insertPagesFlow('pdf', S.pages.length - 1)),
    tbBtn('image', 'Imagem → página', () => insertPagesFlow('img', S.pages.length - 1)), tbBtn('droplets', 'Marca d’água', openWatermark),
    tbBtn('list-ordered', 'Cabeç./Numeração', openHeaderFooter), tbBtn('file-image', 'Página → imagem', openExportImage),
    tbBtn('info', 'Propriedades', openProps), tbBtn('download-cloud', 'Update', openUpdate), tbBtn('sun-moon', 'Tema', cycleTheme), tbBtn('x-circle', 'Fechar', closeDoc)]
};
function renderToolbar() {
  const tb = $('#toolbar'); tb.textContent = ''; tb.append(...TABS[S.tab]()); refreshIcons(); updateToolUi();
}
function setTab(t) {
  S.tab = t; if (S.tool) { S.tool = null; applyToolClass(); }
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  renderToolbar(); updateOptbar(); updateCtx();
}
function updateToolUi() {
  $$('#toolbar .tb').forEach(b => { if (b.dataset.tool) b.classList.toggle('on', b.dataset.tool === S.tool); });
  updateOptbar();
}
function updateOptbar() {
  const o = $('#optbar'); o.textContent = ''; const t = S.tool; if (!t) { o.hidden = true; return; }
  const sw = (list, cur, set) => list.forEach(c => o.append(h('button', { class: 'swatch' + (c.toLowerCase() === (cur || '').toLowerCase() ? ' on' : ''), style: { background: c }, 'aria-label': c, onclick: () => { set(c); updateOptbar(); } })));
  if (t === 'hl') sw(HL_PALETTE, S.hlColor, c => { S.hlColor = c; });
  else if (t === 'ul' || t === 'st') sw(PALETTE, S.color, c => { S.color = c; });
  else if (['pen', 'rect', 'ellipse', 'line', 'arrow'].includes(t)) {
    sw(PALETTE, S.color, c => { S.color = c; });
    o.append(h('span', { class: 'opt-lbl' }, 'Espessura'));
    [1, 2, 3, 5, 8].forEach(w => o.append(h('button', { class: 'lw' + (S.lw === w ? ' on' : ''), 'aria-label': 'Espessura ' + w, onclick: () => { S.lw = w; updateOptbar(); } }, h('i', { style: { height: w + 'px' } }))));
  } else if (t === 'text') {
    sw(PALETTE, S.textColor || '#111111', c => { S.textColor = c; });
    o.append(h('button', { class: 'chip', onclick: () => { const i = FS_STEPS.findIndex(v => v >= S.fs); S.fs = FS_STEPS[Math.max(0, i - 1)]; updateOptbar(); } }, 'A−'),
      h('span', { class: 'opt-lbl' }, S.fs + ' pt'),
      h('button', { class: 'chip', onclick: () => { const i = FS_STEPS.findIndex(v => v > S.fs); S.fs = FS_STEPS[i < 0 ? FS_STEPS.length - 1 : i]; updateOptbar(); } }, 'A+'));
  }
  if (HINTS[t]) o.append(h('span', { class: 'opt-lbl', style: { whiteSpace: 'nowrap' } }, HINTS[t]));
  o.hidden = !o.children.length;
}
$$('#tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));

/* ===== Documento: fechar / abrir ===== */
async function closeDoc() {
  if (S.dirty && !(await confirmBox('Fechar documento', 'Há alterações não salvas. Deseja descartá-las?', 'Descartar'))) return;
  S.sources.forEach(s => { try { s.doc.destroy(); } catch (e) { } });
  S.sources.clear(); S.pages = []; S.assets = {}; S.sel = null; S.tool = null; thumbCache.clear(); search.cache.clear();
  pagesEl.textContent = ''; closeSearch(); $('#editor').hidden = true; $('#home').hidden = false; $('#ctx').hidden = true;
}
async function guard(msg, fn) {
  try { await busy(msg, fn); } catch (e) { console.error(e); toast(e.message || 'Algo deu errado.', 5000); }
}
$('#hOpen').onclick = async () => {
  const [f] = await pickFiles('application/pdf,.pdf'); if (!f) return;
  guard('Abrindo PDF…', async () => { const id = await addSource(f); await openDocument(await pageRecords(id), f.name); });
};
$('#hBlank').onclick = () => openDocument([blankRecord()], 'novo-documento.pdf');
$('#hImages').onclick = async () => {
  const files = await pickFiles('image/*', true); if (!files.length) return;
  guard('Carregando imagens…', async () => openDocument(await imagesToRecords(files), 'imagens.pdf'));
};
$('#hMerge').onclick = async () => {
  const files = await pickFiles('application/pdf,.pdf', true); if (!files.length) return;
  if (files.length < 2) toast('Escolha dois ou mais PDFs para mesclar (você pode adicionar outros depois).');
  guard('Mesclando…', async () => openDocument(await mergeFiles(files), 'mesclado.pdf'));
};
$('#hSample').onclick = () => guard('Criando exemplo…', async () => {
  const bytes = await makeSample(); const id = await addSourceBytes(bytes, 'documento-exemplo.pdf'); await openDocument(await pageRecords(id), 'documento-exemplo.pdf');
});
$('#homeTheme').onclick = cycleTheme;
$('#bBack').onclick = closeDoc; $('#bUndo').onclick = undo; $('#bRedo').onclick = redo; $('#bSave').onclick = exportAndSave;

/* ===== Atalhos de teclado ===== */
document.addEventListener('keydown', e => {
  if ($('#editor').hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || $('#sheet-root').children.length) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); exportAndSave(); }
  else if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); }
  else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); dupSel(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); delSel(); }
  else if (e.key === 'Escape') { if (S.tool) setTool(S.tool); else deselect(); }
  else if (S.sel && e.key.startsWith('Arrow')) {
    const s = getSel(); if (!s) return; e.preventDefault(); const st = e.shiftKey ? 10 : 1;
    const dv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key]; const [bx, by] = v2bVec(s.pg, ...dv);
    const pre = snap(); applyDrag(s.it, JSON.parse(JSON.stringify(s.it)), 'move', bx, by); pushUndo(pre); rebuildItem(s.pg, s.it);
  }
});

/* ===== Início ===== */
try { S.theme = localStorage.getItem('pdfpro.theme') || 'auto'; } catch (e) { }
applyTheme(); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
refreshIcons(); updateUndoUi();

/* abertura animada */
(function(){const sp=document.getElementById('splash');if(!sp)return;let done=0;const end=()=>{if(done)return;done=1;sp.classList.add('out');setTimeout(()=>sp.remove(),500)};setTimeout(end,3500);sp.addEventListener('click',end)})();

/* Update: botão da tela inicial, selo no menu Mais e verificação automática */
(function () {
  const b = document.getElementById('hUpdate'); if (b) b.onclick = openUpdate;
  const t = document.querySelector('#tabs [data-tab=more]'); if (t) t.append(h('span', { class: 'ubadge' }, '!'));
  updInit();
  updInstalled().then(i => { const e = document.getElementById('hUpdV'); if (e) e.textContent = 'Versão instalada: ' + i.versionName; });
})();

/* PDF recebido de fora (Abrir com / Compartilhar), só no app Android */
async function openExternalPdf(e) {
  if (!e) return;
  if (e.error) { toast(e.error, 5000); return; }
  if (!$('#editor').hidden) { await closeDoc(); if (!$('#editor').hidden) return; }
  guard('Abrindo PDF…', async () => {
    const url = Capacitor.convertFileSrc(String(e.path).startsWith('file://') ? e.path : 'file://' + e.path);
    const r = await fetch(url);
    if (!r.ok) throw new Error('Não foi possível ler o PDF recebido (' + r.status + ').');
    const bytes = new Uint8Array(await r.arrayBuffer());
    const id = await addSourceBytes(bytes, e.name || 'documento.pdf');
    await openDocument(await pageRecords(id), e.name || 'documento.pdf');
  });
}
(function () {
  const np = updNP();
  if (updNative() && np && np.addListener) np.addListener('pdfOpened', openExternalPdf);
})();
