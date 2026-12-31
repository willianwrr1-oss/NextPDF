'use strict';
/* ===== Telas de conversão: PDF para Word, Office para PDF e imagens para PDF ===== */
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const stepMsg = t => { const m = $('#busyMsg') || $('#busy span'); if (m) m.textContent = t; };

/* ----- PDF para Word ----- */
async function toolWord() {
  const inp = await readInput('PDF para Word'); if (!inp) return; const n = inp.doc.numPages;
  openSheet('PDF para Word', (b, close, api) => {
    const pages = h('input', { type: 'text', placeholder: 'todas', inputmode: 'text' });
    b.append(h('p', { class: 'hint', style: { marginTop: 0 } }, inp.name + ' · ' + n + (n === 1 ? ' página' : ' páginas')), n > 1 ? field('Páginas', pages, 'Exemplo: 1-3, 5') : null,
      h('p', { class: 'hint' }, 'O texto vira parágrafo editável, com fonte, cor, recuo e alinhamento. Tabelas com linhas viram tabelas do Word. Gráficos e logotipos entram como imagem.'));
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => {
      const idx = pages.value.trim() ? (parseRange(pages.value, n) || []) : null; if (idx && !idx.length) throw new Error('Confira as páginas. Exemplo: 1-3, 5');
      const R = await busy('Convertendo…', () => pdfToWord(inp.doc, { idx: idx || undefined, onPage: (i, t) => stepMsg(`Convertendo página ${i} de ${t}…`) }));
      if (!R.bytes) throw new Error('Este PDF é uma imagem escaneada, sem texto para converter. O reconhecimento de texto (OCR) ainda não está disponível.'); close();
      doneSheet({ title: 'Word pronto', name: baseName(inp.name) + '.docx', data: R.bytes, mime: DOCX_MIME, info: `${R.pages} página${R.pages === 1 ? '' : 's'}${R.tables ? ` · ${R.tables} tabela${R.tables === 1 ? '' : 's'}` : ''}`, extra: q => {
        if (R.scanned) q.append(h('p', { class: 'warn' }, R.scanned === 1 ? 'Uma página é imagem escaneada e entrou como figura, sem texto editável.' : R.scanned + ' páginas são imagens escaneadas e entraram como figura, sem texto editável.'));
        q.append(h('p', { class: 'hint' }, 'Se o PDF usa uma fonte que não está instalada no computador, o Word troca por outra parecida e a quebra das linhas pode mudar um pouco.')); } });
    }) }, 'Converter'));
  });
}

/* ----- Word, Excel e PowerPoint para PDF ----- */
const OFFICE = {
  word: { title: 'Word para PDF', ext: '.docx', acc: `${DOCX_MIME},application/vnd.ms-word.document.macroEnabled.12,.docx,.docm`, app: 'Word', old: '.doc', part: 'word/document.xml', make: (b, o) => docxPages(b, o) },
  excel: { title: 'Excel para PDF', ext: '.xlsx', acc: `${XLSX_MIME},application/vnd.ms-excel.sheet.macroEnabled.12,.xlsx,.xlsm`, app: 'Excel', old: '.xls', part: 'xl/workbook.xml', make: (b, o) => xlsxPages(b, o) },
  ppt: { title: 'PowerPoint para PDF', ext: '.pptx', acc: 'application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.presentationml.slideshow,.pptx,.ppsx,.pptm', app: 'PowerPoint', old: '.ppt', part: 'ppt/presentation.xml', make: (b, o) => pptxPages(b, o) }
};
/** Confere o arquivo antes de converter e explica o problema em português. */
function checkOffice(b, K) {
  const ole = b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0;
  if (ole) { const s = 'EncryptedPackage'.split('').flatMap(c => [c.charCodeAt(0), 0]); let enc = false; for (let i = 0; i < b.length - s.length && !enc; i += 2) { if (b[i] === 69 && b[i + 2] === 110) { let j = 0; while (j < s.length && b[i + j] === s[j]) j++; enc = j === s.length; } } throw new Error(enc ? `Este arquivo tem senha. Abra no ${K.app}, retire a senha e tente de novo.` : `Este arquivo está no formato antigo (${K.old}). Abra no ${K.app}, use Salvar como ${K.ext} e tente de novo.`); }
  let names; try { names = Object.keys(fflate.unzipSync(b, { filter: f => f.name === K.part })); } catch (e) { throw new Error('O arquivo está danificado ou não é do ' + K.app + '.'); } if (!names.length) throw new Error(`Este arquivo não é do ${K.app} (${K.ext}).`);
}
const sheetNames = b => { try { const Z = new Pkg(b), w = Z.xml('xl/workbook.xml'); return kids(kid(w, 'sheets'), 'sheet').map((s, i) => ({ i, n: at(s, 'name'), v: at(s, 'state', 'visible') === 'visible' })).filter(s => s.v); } catch (e) { return []; } };
const toolOffice = kind => async () => {
  const K = OFFICE[kind], [f] = await pickFiles(K.acc); if (!f) return; const bytes = new Uint8Array(await f.arrayBuffer()); checkOffice(bytes, K);
  const go = async (o, close) => {
    const R = await busy('Convertendo…', async () => { await new Promise(r => setTimeout(r, 30)); const pages = await K.make(bytes, { ...o, name: f.name, onSlide: (i, t) => stepMsg(`Convertendo slide ${i} de ${t}…`), onSheet: n => stepMsg(`Convertendo ${n}…`) }); if (!pages.length) throw new Error('Não há conteúdo para converter neste arquivo.'); stepMsg('Gravando o PDF…'); return { pages, data: await writeOps(pages, { title: baseName(f.name) }) }; });
    close && close(); const n = R.pages.length; doneSheet({ title: 'PDF pronto', name: baseName(f.name) + '.pdf', data: R.data, info: `${n} página${n === 1 ? '' : 's'}`, extra: q => { if (R.pages.semValor) q.append(h('p', { class: 'warn' }, `${R.pages.semValor} fórmula${R.pages.semValor === 1 ? '' : 's'} sem resultado gravado no arquivo ${R.pages.semValor === 1 ? 'ficou' : 'ficaram'} em branco. Abra e salve a planilha no Excel antes de converter.`)); pdfPreview(q, R.data); } });
  };
  if (kind !== 'excel') return go({});
  const names = sheetNames(bytes);
  openSheet(K.title, (b, close, api) => {
    const fit = pick1([['page', 'Ajustar à largura', 'Todas as colunas em uma página'], ['excel', 'Como no Excel', 'Segue a impressão da planilha']], 'page'), ck = names.length > 1 ? names.map(n => { const c = check(n.n, true); c._n = n.i; return c; }) : [];
    b.append(h('p', { class: 'hint', style: { marginTop: 0 } }, f.name), field('Tamanho', fit), ck.length ? h('div', {}, h('span', { class: 'lbl' }, 'Planilhas'), ...ck) : null);
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => { const sel = ck.filter(c => c.box.checked).map(c => c._n); if (ck.length && !sel.length) throw new Error('Escolha ao menos uma planilha.'); await go({ fit: fit.value, sheets: ck.length ? sel : undefined }, close); }) }, 'Converter'));
  });
};
/** Prévia do PDF gerado (até 12 páginas). */
async function pdfPreview(box, data) {
  const area = h('div', { class: 'pprev' }); box.append(area); try {
    const d = await pdfjsLib.getDocument({ data: data.slice() }).promise, n = Math.min(12, d.numPages); for (let i = 1; i <= n && area.isConnected; i++) { const p = await d.getPage(i), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: Math.min(2, 520 / v0.width) }), c = h('canvas', {}); c.width = v.width; c.height = v.height; await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; area.append(c); }
    if (d.numPages > n) area.append(h('small', { class: 'hint' }, `+ ${d.numPages - n} páginas`)); d.destroy();
  } catch (e) { console.warn('prévia', e); }
}

/* ----- Imagens para PDF ----- */
const PG_SZ = { a4: [595.28, 841.89], a3: [841.89, 1190.55], letter: [612, 792] };
async function imagesPdf(list, o) {
  const d = await PDFDocument.create(); let k = 0;
  for (const q of list) {
    stepMsg(`Montando página ${++k} de ${list.length}…`); const b = Uint8Array.from(atob(q.src.split(',')[1]), c => c.charCodeAt(0)), im = /^data:image\/png/.test(q.src) ? await d.embedPng(b) : await d.embedJpg(b), m = o.margin; let W, H;
    if (o.size === 'img') { const s = Math.min(1, 14000 / Math.max(q.w, q.h)) * .75; W = q.w * s + 2 * m; H = q.h * s + 2 * m; } else { [W, H] = PG_SZ[o.size]; if (o.orient === 'l' || (o.orient === 'auto' && q.w > q.h)) [W, H] = [H, W]; }
    const s = Math.min((W - 2 * m) / q.w, (H - 2 * m) / q.h), w = q.w * s, hh = q.h * s; d.addPage([W, H]).drawImage(im, { x: (W - w) / 2, y: (H - hh) / 2, width: w, height: hh }); await new Promise(r => setTimeout(r));
  }
  d.setProducer('NextPDF'); return d.save();
}
async function toolImgPdf() {
  const load = async () => { const fs = await pickFiles('image/*', true); if (!fs.length) return []; const out = []; let bad = 0; await busy('Carregando imagens…', async () => { for (const f of fs) { try { const r = await fileToImageData(f, 3000, false); out.push({ ...r, name: f.name }); } catch (e) { bad++; } } }); if (bad) toast(bad === 1 ? 'Uma imagem não pôde ser aberta. Use JPG, PNG ou WebP.' : bad + ' imagens não puderam ser abertas. Use JPG, PNG ou WebP.', 5500); return out; };
  const list = await load(); if (!list.length) return;
  openSheet('Imagens para PDF', (b, close, api) => {
    const size = pick1([['a4', 'A4'], ['a3', 'A3'], ['letter', 'Carta'], ['img', 'Da imagem']], 'a4'), orient = pick1([['auto', 'Automática'], ['p', 'Retrato'], ['l', 'Paisagem']], 'auto'), margin = pick1([[0, 'Sem margem'], [24, 'Pequena'], [48, 'Grande']], 24), grid = h('div', { class: 'imgs' }), of = field('Orientação', orient); size.onpick = v => { of.style.display = v === 'img' ? 'none' : ''; };
    const draw = () => { grid.textContent = ''; list.forEach((q, i) => { const mv = d => () => { const j = i + d; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; draw(); }; grid.append(h('div', { class: 'im' }, h('img', { src: q.src, alt: q.name }), h('b', {}, String(i + 1)), h('div', { class: 'imb' }, h('button', { type: 'button', 'aria-label': 'Mover para antes', disabled: i === 0 ? '' : null, onclick: mv(-1) }, ic('chevron-left')), h('button', { type: 'button', 'aria-label': 'Remover imagem', onclick: () => { list.splice(i, 1); draw(); } }, ic('trash-2')), h('button', { type: 'button', 'aria-label': 'Mover para depois', disabled: i === list.length - 1 ? '' : null, onclick: mv(1) }, ic('chevron-right'))))); }); grid.append(h('button', { type: 'button', class: 'im add', onclick: run(async () => { list.push(...await load()); draw(); }) }, ic('plus'), h('small', {}, 'Adicionar'))); refreshIcons(); };
    b.append(grid, field('Página', size), of, field('Margem', margin)); draw();
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => { if (!list.length) throw new Error('Adicione ao menos uma imagem.'); const data = await busy('Montando o PDF…', () => imagesPdf(list, { size: size.value, orient: orient.value, margin: margin.value })), n = list.length; close(); doneSheet({ title: 'PDF pronto', name: (n === 1 ? baseName(list[0].name) : 'Imagens') + '.pdf', data, info: `${n} página${n === 1 ? '' : 's'}`, extra: q => { pdfPreview(q, data); } }); }) }, 'Criar PDF'));
  }, { sticky: true });
}
