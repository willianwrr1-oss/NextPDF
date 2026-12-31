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
/** Ferramenta ativa: aparece na faixa de opções, com × para encerrar. */
const TOOL_NAMES = { hl: ['highlighter', 'Destacar'], ul: ['underline', 'Sublinhar'], st: ['strikethrough', 'Riscar'], pen: ['pencil', 'Caneta'], rect: ['square', 'Retângulo'], ellipse: ['circle', 'Elipse'], line: ['minus', 'Linha'], arrow: ['arrow-up-right', 'Seta'], text: ['type', 'Texto'], edittext: ['text-cursor-input', 'Editar texto'], white: ['eraser', 'Apagar área'], form: ['form-input', 'Formulário'] };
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
    tbBtn('search', 'Buscar', () => { showBar(false); openSearch(); }), tbBtn('zoom-out', 'Reduzir', () => setZoom(S.zoom / 1.25)), tbBtn('zoom-in', 'Ampliar', () => setZoom(S.zoom * 1.25)),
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
    tbBtn('wrench', 'Ferramentas', openTools),
    tbBtn('download', 'Salvar PDF', exportAndSave), tbBtn('combine', 'Mesclar PDF', () => insertPagesFlow('pdf', S.pages.length - 1)),
    tbBtn('image', 'Imagem → página', () => insertPagesFlow('img', S.pages.length - 1)), tbBtn('droplets', 'Marca d’água', openWatermark),
    tbBtn('list-ordered', 'Cabeç./Numeração', openHeaderFooter), tbBtn('file-image', 'Página → imagem', openExportImage),
    tbBtn('info', 'Propriedades', openProps), tbBtn('settings', 'Configurações', openSettings), tbBtn('x-circle', 'Fechar aba', () => curTab && closeTab(curTab))]
};
function renderToolbar() {
  const tb = $('#toolbar'); tb.textContent = ''; tb.append(...TABS[S.tab]()); refreshIcons(); updateToolUi();
}
/* A barra de botões fica por cima da página e só aparece quando chamada: tocar no menu abre, tocar de novo ou na página fecha. */
function showBar(on) {
  const tb = $('#toolbar'); if (tb.hidden === !on) return; tb.hidden = !on; document.body.classList.toggle('bar-up', on); if (on) tb.scrollLeft = 0; markTab();
}
function markTab() {
  const open = !$('#toolbar').hidden; $$('#tabs button').forEach(b => { const me = b.dataset.tab === S.tab; b.classList.toggle('on', me && (open || !!S.tool)); b.setAttribute('aria-expanded', me && open ? 'true' : 'false'); });
}
viewer.addEventListener('pointerdown', () => showBar(false), true);
function setTab(t, open = true) {
  S.tab = t; if (S.tool) { S.tool = null; applyToolClass(); }
  renderToolbar(); showBar(open); markTab(); updateCtx();
}
function updateToolUi() {
  $$('#toolbar .tb').forEach(b => { if (b.dataset.tool) b.classList.toggle('on', b.dataset.tool === S.tool); });
  updateOptbar(); markTab();
}
function updateOptbar() {
  const o = $('#optbar'); o.textContent = ''; const t = S.tool; if (!t) { o.hidden = true; return; }
  const tl = TOOL_NAMES[t]; if (tl) o.append(h('button', { class: 'toolchip', 'aria-label': 'Encerrar ' + tl[1], onclick: () => setTool(t) }, ic(tl[0]), h('span', {}, tl[1]), ic('x')));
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
  if (CFG.remember) { CFG.tools = { color: S.color, hlColor: S.hlColor, lw: S.lw, fs: S.fs, textColor: S.textColor }; saveCfg(); }
  if (HINTS[t]) o.append(h('span', { class: 'opt-lbl', style: { whiteSpace: 'nowrap' } }, HINTS[t]));
  o.hidden = !o.children.length; refreshIcons();
}
$$('#tabs button').forEach(b => b.addEventListener('click', () => { const t = b.dataset.tab; if (t !== S.tab) setTab(t); else showBar($('#toolbar').hidden); }));

/* ===== Documento: fechar / abrir ===== */
function closeDoc() { showHome(); }   /* o botão ‹ volta ao início; as abas continuam abertas */
async function guard(msg, fn) {
  try { await busy(msg, fn); } catch (e) { console.error(e); toast(e.message || 'Algo deu errado.', 5000); }
}
$('#hOpen').onclick = async () => {
  const [f] = await pickFiles('application/pdf,.pdf'); if (!f) return;
  guard('Abrindo PDF…', () => openAsTab(async () => { const id = await addSource(f); return { pages: await pageRecords(id), name: f.name }; }, 'f:' + f.name + ':' + f.size));
};
$('#hBlank').onclick = () => guard('Criando…', () => openAsTab(async () => ({ pages: [blankRecord()], name: 'novo-documento.pdf' })));
$('#hImages').onclick = run(toolImgPdf);
$('#hMerge').onclick = async () => {
  const files = await pickFiles('application/pdf,.pdf', true); if (!files.length) return;
  if (files.length < 2) toast('Escolha dois ou mais PDFs para mesclar (você pode adicionar outros depois).');
  guard('Mesclando…', () => openAsTab(async () => ({ pages: await mergeFiles(files), name: 'mesclado.pdf' })));
};
$('#hSample').onclick = () => guard('Criando exemplo…', async () => {
  await openAsTab(async () => { const bytes = await makeSample(); const id = await addSourceBytes(bytes, 'documento-exemplo.pdf'); return { pages: await pageRecords(id), name: 'documento-exemplo.pdf' }; });
});
$('#hTools').onclick = openTools;
$('#hCfg').onclick = openSettings;
$('#bBack').onclick = closeDoc; $('#bSearch').onclick = () => { showBar(false); $('#searchbar').hidden ? openSearch() : closeSearch(); }; $('#bUndo').onclick = undo; $('#bRedo').onclick = redo; $('#bSave').onclick = exportAndSave;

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
  else if (e.key === 'Escape') { if (!$('#toolbar').hidden) showBar(false); else if (S.tool) setTool(S.tool); else deselect(); }
  else if (S.sel && e.key.startsWith('Arrow')) {
    e.preventDefault(); const st = e.shiftKey ? 10 : 1;
    nudge(...{ ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key]);
  }
});

/* ===== Início ===== */
try { S.theme = localStorage.getItem('pdfpro.theme') || 'auto'; } catch (e) { }
applyTheme(); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
refreshIcons(); updateUndoUi();

/* abertura animada */
(function(){const sp=document.getElementById('splash');if(!sp)return;let done=0;if(!CFG.splash){sp.remove();return}const end=()=>{if(done)return;done=1;sp.classList.add('out');setTimeout(()=>sp.remove(),500)};setTimeout(end,3500);sp.addEventListener('click',end)})();

/* Update: selo na engrenagem e no menu Mais; verificação automática */
(function () {
  const t = document.querySelector('#tabs [data-tab=more]'); if (t) t.append(h('span', { class: 'ubadge' }, '!'));
  updInit();
})();

/* PDF recebido de fora (Abrir com / Compartilhar), só no app Android */
async function openExternalPdf(e) {
  if (!e) return;
  if (e.error) { toast(e.error, 5000); return; }
  guard('Abrindo PDF…', async () => {
    const url = Capacitor.convertFileSrc(String(e.path).startsWith('file://') ? e.path : 'file://' + e.path);
    const r = await fetch(url);
    if (!r.ok) throw new Error('Não foi possível ler o PDF recebido (' + r.status + ').');
    const bytes = new Uint8Array(await r.arrayBuffer());
    const nm = e.name || 'documento.pdf', key = 'f:' + nm + ':' + bytes.length;
    await openAsTab(async () => { const id = await addSourceBytes(bytes, nm); return { pages: await pageRecords(id), name: nm }; }, key);
  });
}

/* Botão voltar do Android: fecha o que estiver aberto por cima, depois volta ao início, depois sai */
function goBack() {
  if (!$('#busy').hidden) return;
  if ($('#pop-root').children.length) { $('#pop-root').textContent = ''; return; }
  if (sheets.length) { sheets[sheets.length - 1].close(); return; }
  if (!$('#editor').hidden) {
    if (gesture) return cancelGesture();
    if (!$('#toolbar').hidden) return showBar(false);
    if (preciseOpen) return togglePrecise();
    if (!$('#searchbar').hidden) return closeSearch();
    if (S.tool) return setTool(S.tool);
    if (S.sel) return deselect();
    return showHome();
  }
  const np = updNP(); if (np && np.exitApp) np.exitApp();
}

/* Abertura: tela inicial, último arquivo ou todas as abas; só depois entram os PDFs recebidos de fora */
(async function start() {
  const np = updNP(), nat = updNative() && np && np.addListener;
  if (nat) np.addListener('backButton', goBack);
  try { const CP = Capacitor.Plugins; if (nat && CP.Filesystem) CP.Filesystem.rmdir({ path: 'saida', directory: 'CACHE', recursive: true }).catch(() => { }); } catch (e) { }
  try { await restoreSession(); } catch (e) { console.warn('sessão', e); }
  if (nat) np.addListener('pdfOpened', openExternalPdf);
})();
