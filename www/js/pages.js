'use strict';
/* ===== Páginas: organizar, inserir, mesclar, documento de exemplo, ferramentas ===== */
function parseRange(str, n) {
  const out = [];
  for (const part of String(str).split(/[,;]/)) {
    const t = part.trim(); if (!t) continue;
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(t); if (!m) return null;
    let a = +m[1], b = m[2] ? +m[2] : a; if (a < 1 || b < 1 || a > n || b > n) return null;
    if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1); else for (let i = a; i >= b; i--) out.push(i - 1);
  }
  return out;
}
function structureChanged() { buildViewer(); updateInfo(); updateBadge(); updateCtx(); }

/* ===== Carregar PDFs / imagens como páginas ===== */
async function loadPdfPages(file, askRange = true) {
  const id = await addSource(file); const n = S.sources.get(id).doc.numPages; let idxs = null;
  if (askRange && n > 1) {
    const v = await askText(`Inserir de “${file.name}”`, { label: `Páginas de 1 a ${n} (vazio = todas). Ex.: 1-3, 5`, placeholder: 'todas', ok: 'Inserir' });
    if (v === null) return [];
    if (v.trim()) { idxs = parseRange(v, n); if (!idxs || !idxs.length) { toast('Intervalo inválido.'); return []; } }
  }
  return busy('Lendo páginas…', () => pageRecords(id, idxs));
}
async function imagesToRecords(files) {
  const recs = [];
  for (const f of files) {
    const r = await fileToImageData(f, 2400, false);
    const land = r.w > r.h, W = land ? 841.89 : 595.28, H = land ? 595.28 : 841.89, m = 24;
    const k = Math.min((W - 2 * m) / r.w, (H - 2 * m) / r.h), w = r.w * k, hh = r.h * k, a = uid(); S.assets[a] = r.src;
    const pg = blankRecord(W, H); pg.items.push({ id: uid(), t: 'img', a, x: (W - w) / 2, y: (H - hh) / 2, w, h: hh, k: 'image' }); recs.push(pg);
  }
  return recs;
}
async function insertPagesFlow(kind, afterIndex) {
  let recs = [];
  if (kind === 'blank') {
    const ref = S.pages[clamp(afterIndex, 0, S.pages.length - 1)]; const [w, hh] = ref ? viewDims(ref) : [595.28, 841.89]; recs = [blankRecord(w, hh)];
  } else if (kind === 'pdf') {
    const files = await pickFiles('application/pdf,.pdf', true); if (!files.length) return;
    try { for (const f of files) recs.push(...await loadPdfPages(f, files.length === 1)); }
    catch (e) { return toast(e.message, 4500); }
  } else if (kind === 'img') {
    const files = await pickFiles('image/*', true); if (!files.length) return;
    await busy('Carregando imagens…', async () => { recs = await imagesToRecords(files); });
  }
  if (!recs.length) return;
  mutate(() => S.pages.splice(afterIndex + 1, 0, ...recs));
  structureChanged(); scrollToPage(afterIndex + 1, false); toast(`${recs.length} página${recs.length > 1 ? 's' : ''} inserida${recs.length > 1 ? 's' : ''}.`);
  return recs;
}
function insertMenu(afterIndex, after) {
  openSheet('Inserir páginas', (b, close) => {
    const go = k => async () => { close(); await insertPagesFlow(k, afterIndex); after && after(); };
    b.append(h('div', { class: 'list' },
      h('button', { class: 'li', onclick: go('blank') }, ic('file-plus-2'), h('span', {}, 'Página em branco', h('small', {}, 'Mesmo tamanho da página atual'))),
      h('button', { class: 'li', onclick: go('pdf') }, ic('file-input'), h('span', {}, 'De outro PDF', h('small', {}, 'Todas as páginas ou um intervalo'))),
      h('button', { class: 'li', onclick: go('img') }, ic('image'), h('span', {}, 'Imagens', h('small', {}, 'Cada foto vira uma página')))));
  });
}

/* ===== Operações em páginas (por uids) ===== */
function pagesOf(uids) { return S.pages.filter(p => uids.has(p.uid)); }
function rotatePages(uids, delta) {
  mutate(() => pagesOf(uids).forEach(p => { p.u = (p.u + delta + 360) % 360; }));
  pagesOf(uids).forEach(refreshPage);
}
function deletePages(uids) {
  if (uids.size >= S.pages.length) { toast('O documento precisa ter ao menos uma página.'); return false; }
  mutate(() => { S.pages = S.pages.filter(p => !uids.has(p.uid)); }); structureChanged(); return true;
}
function duplicatePages(uids) {
  mutate(() => {
    const out = [];
    for (const p of S.pages) { out.push(p); if (uids.has(p.uid)) { const c = JSON.parse(JSON.stringify(p)); c.uid = uid(); c.items.forEach(i => { i.id = uid(); }); out.push(c); } }
    S.pages = out;
  });
  structureChanged();
}
function movePages(uids, dir) {
  mutate(() => {
    const a = S.pages, sel = p => uids.has(p.uid);
    if (dir < 0) { for (let i = 1; i < a.length; i++) if (sel(a[i]) && !sel(a[i - 1])) [a[i - 1], a[i]] = [a[i], a[i - 1]]; }
    else { for (let i = a.length - 2; i >= 0; i--) if (sel(a[i]) && !sel(a[i + 1])) [a[i + 1], a[i]] = [a[i], a[i + 1]]; }
  });
  structureChanged();
}

/* ===== Organizador (grade de miniaturas) ===== */
const thumbCache = new Map();
async function renderThumb(pg, box) {
  const rot = (pg.r0 + pg.u) % 360, key = pg.uid + '|' + rot + '|' + pg.items.length + '|' + (pg.blank ? 1 : 0);
  const cv = document.createElement('canvas');
  if (thumbCache.has(key)) { const c = thumbCache.get(key); cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0); box.append(cv); return; }
  const [vw, vh] = viewDims(pg), k = Math.min(300 / Math.max(vw, vh), 1.2) * Math.min(devicePixelRatio || 1, 2);
  cv.width = Math.round(vw * k); cv.height = Math.round(vh * k); const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  box.append(cv);
  if (!pg.blank) {
    try { const page = await S.sources.get(pg.src).doc.getPage(pg.idx + 1); const vp = page.getViewport({ scale: cv.width / vw, rotation: rot });
      await page.render({ canvasContext: c, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE }).promise; } catch (e) { }
  } else {
    for (const it of pg.items) if (it.t === 'img') { try { const im = await loadImg(S.assets[it.a]); const [x, y] = b2v(pg, it.x, it.y); const sw = pg.u % 180;
      c.save(); const [cx, cy] = b2v(pg, it.x + it.w / 2, it.y + it.h / 2); c.translate(cx * k, cy * k); c.rotate(pg.u * Math.PI / 180); c.drawImage(im, -it.w * k / 2, -it.h * k / 2, it.w * k, it.h * k); c.restore(); } catch (e) { } }
  }
  if (thumbCache.size > 200) thumbCache.delete(thumbCache.keys().next().value);
  thumbCache.set(key, cv);
}
function openOrganizer(initialUid) {
  const sel = new Set(initialUid ? [initialUid] : []);
  openSheet('Organizar páginas', (b, close, api) => {
    const grid = h('div', { class: 'org-grid' }); b.append(grid);
    const bar = h('div', { class: 'orgbar' }); api.panel.append(bar);
    const title = $('b', api.head);
    const selAll = h('button', { class: 'chip', onclick: () => { if (sel.size === S.pages.length) sel.clear(); else S.pages.forEach(p => sel.add(p.uid)); sync(); } }, 'Selecionar tudo');
    api.head.insertBefore(selAll, api.head.lastChild);
    api.head.style.gap = '8px'; title.style.flex = 1;
    let dragUid = null;
    function sync() {
      title.textContent = sel.size ? `${sel.size} selecionada${sel.size > 1 ? 's' : ''}` : `Páginas (${S.pages.length})`;
      $$('.th', grid).forEach(t => t.classList.toggle('on', sel.has(t.dataset.uid)));
      $$('.orgbar .tb', api.panel).forEach(t => { if (t.dataset.need) t.disabled = !sel.size; });
      selAll.textContent = sel.size === S.pages.length ? 'Limpar' : 'Selecionar tudo';
    }
    async function draw() {
      grid.textContent = '';
      const cards = S.pages.map((pg, i) => {
        const box = h('div', { class: 'box' });
        const t = h('div', { class: 'th', 'data-uid': pg.uid, draggable: true, onclick: () => { sel.has(pg.uid) ? sel.delete(pg.uid) : sel.add(pg.uid); sync(); }, ondblclick: () => { close(); scrollToPage(i, false); } },
          box, h('span', { class: 'chk' }, ic('check')), h('small', {}, String(i + 1)));
        t.addEventListener('dragstart', e => { dragUid = pg.uid; e.dataTransfer.effectAllowed = 'move'; });
        t.addEventListener('dragover', e => { e.preventDefault(); t.classList.add('over'); });
        t.addEventListener('dragleave', () => t.classList.remove('over'));
        t.addEventListener('drop', e => {
          e.preventDefault(); t.classList.remove('over'); if (!dragUid || dragUid === pg.uid) return;
          const moving = sel.has(dragUid) ? S.pages.filter(p => sel.has(p.uid)) : [pageByUid(dragUid)];
          mutate(() => { const rest = S.pages.filter(p => !moving.includes(p)); const at = rest.indexOf(pg); const before = S.pages.indexOf(pageByUid(dragUid)) > i ? at : at + 1; rest.splice(before, 0, ...moving); S.pages = rest; });
          dragUid = null; structureChanged(); draw();
        });
        grid.append(t); return [pg, box];
      });
      refreshIcons(); sync();
      for (const [pg, box] of cards) { if (!grid.isConnected) return; await renderThumb(pg, box); }
    }
    const tb = (icon, label, fn, need = true) => { const x = h('button', { class: 'tb', onclick: fn }, ic(icon), label); if (need) { x.dataset.need = 1; x.disabled = true; } return x; };
    bar.append(
      tb('rotate-ccw', 'Girar ←', () => { rotatePages(new Set(sel), -90); draw(); }),
      tb('rotate-cw', 'Girar →', () => { rotatePages(new Set(sel), 90); draw(); }),
      tb('arrow-left', 'Mover', () => { movePages(new Set(sel), -1); draw(); }),
      tb('arrow-right', 'Mover', () => { movePages(new Set(sel), 1); draw(); }),
      tb('copy', 'Duplicar', () => { duplicatePages(new Set(sel)); draw(); }),
      tb('trash-2', 'Excluir', () => { if (deletePages(new Set(sel))) { sel.clear(); draw(); } }),
      tb('file-output', 'Extrair', () => saveSubset(S.pages.filter(p => sel.has(p.uid)), '_extraido')),
      tb('plus', 'Inserir', () => { const last = Math.max(-1, ...S.pages.map((p, i) => sel.has(p.uid) ? i : -1)); insertMenu(sel.size ? last : S.pages.length - 1, () => draw()); }, false));
    refreshIcons(); draw();
  }, { full: true, onclose: () => { updateInfo(); } });
}

/* ===== Mesclar ===== */
async function mergeFiles(files) {
  const recs = [];
  for (const f of files) { const id = await addSource(f); recs.push(...await pageRecords(id)); }
  return recs;
}

/* ===== Documento de exemplo ===== */
async function makeSample() {
  const doc = await PDFDocument.create();
  const F = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold), T = await doc.embedFont(StandardFonts.TimesRoman), TB = await doc.embedFont(StandardFonts.TimesRomanBold);
  const A4 = [595.28, 841.89], ink = rgb(.1, .12, .17), grey = rgb(.4, .42, .47);
  const wrap = (p, text, x, y, w, font, size, lh, color = ink) => {
    let line = '';
    for (const word of text.split(' ')) { const t = line ? line + ' ' + word : word; if (font.widthOfTextAtSize(t, size) > w && line) { p.drawText(line, { x, y, size, font, color }); y -= lh; line = word; } else line = t; }
    p.drawText(line, { x, y, size, font, color }); return y - lh;
  };
  /* Página 1: contrato */
  let p = doc.addPage(A4);
  p.drawRectangle({ x: 0, y: 770, width: 595.28, height: 72, color: rgb(.09, .12, .2) });
  p.drawText('CONTRATO DE PRESTAÇÃO DE SERVIÇOS', { x: 40, y: 800, size: 19, font: B, color: rgb(1, 1, 1) });
  p.drawText('Documento de exemplo do NextPDF', { x: 40, y: 782, size: 10, font: F, color: rgb(.75, .8, .9) });
  let y = 730;
  const cl = [
    ['Cláusula 1ª – Do objeto', 'O presente contrato tem por objeto a prestação de serviços de consultoria em qualidade, incluindo auditorias internas, treinamento de equipes e elaboração de relatórios técnicos mensais.'],
    ['Cláusula 2ª – Do prazo', 'O contrato vigorará por 12 (doze) meses, a contar da data de assinatura, podendo ser renovado mediante acordo escrito entre as partes.'],
    ['Cláusula 3ª – Do valor', 'Pelos serviços prestados, a CONTRATANTE pagará à CONTRATADA o valor mensal de R$ 4.500,00 (quatro mil e quinhentos reais), até o quinto dia útil de cada mês.'],
    ['Cláusula 4ª – Da confidencialidade', 'As partes comprometem-se a manter sigilo sobre todas as informações técnicas e comerciais a que tiverem acesso em razão deste contrato.']
  ];
  for (const [t, body] of cl) { p.drawText(t, { x: 40, y, size: 12, font: TB, color: ink }); y -= 18; y = wrap(p, body, 40, y, 515, T, 11.5, 16); y -= 12; }
  p.drawText('Teste: toque em um texto com a ferramenta “Editar texto” e altere este valor.', { x: 40, y: y - 6, size: 10, font: F, color: grey });
  p.drawLine({ start: { x: 50, y: 150 }, end: { x: 260, y: 150 }, thickness: .8, color: ink });
  p.drawLine({ start: { x: 335, y: 150 }, end: { x: 545, y: 150 }, thickness: .8, color: ink });
  p.drawText('CONTRATANTE', { x: 50, y: 135, size: 10, font: B, color: ink }); p.drawText('CONTRATADA', { x: 335, y: 135, size: 10, font: B, color: ink });
  p.drawText('Local e data: ______________________', { x: 50, y: 90, size: 10, font: F, color: grey });
  /* Página 2: formulário */
  p = doc.addPage(A4);
  p.drawText('FICHA CADASTRAL', { x: 40, y: 790, size: 20, font: B, color: ink });
  p.drawText('Formulário interativo — toque nos campos azuis para preencher.', { x: 40, y: 770, size: 10, font: F, color: grey });
  const form = doc.getForm(); const fld = (label, yy) => p.drawText(label, { x: 40, y: yy + 26, size: 10, font: B, color: ink });
  fld('Nome completo', 700); const nome = form.createTextField('nome'); nome.addToPage(p, { x: 40, y: 690, width: 515, height: 26, font: F, borderColor: rgb(.7, .72, .76), borderWidth: 1 });
  fld('E-mail', 640); const em = form.createTextField('email'); em.addToPage(p, { x: 40, y: 630, width: 330, height: 26, font: F, borderColor: rgb(.7, .72, .76), borderWidth: 1 });
  fld('Cidade', 580); const ci = form.createTextField('cidade'); ci.addToPage(p, { x: 40, y: 570, width: 330, height: 26, font: F, borderColor: rgb(.7, .72, .76), borderWidth: 1 });
  p.drawText('Estado', { x: 390, y: 606, size: 10, font: B, color: ink }); p.drawText('Estado', { x: 390, y: 606, size: 10, font: B, color: ink });
  const uf = form.createDropdown('estado'); uf.addOptions(['SP', 'RJ', 'MG', 'RS', 'PR', 'SC', 'BA', 'PE']); uf.addToPage(p, { x: 390, y: 570, width: 165, height: 26, font: F, borderColor: rgb(.7, .72, .76), borderWidth: 1 });
  fld('Observações', 510); const ob = form.createTextField('obs'); ob.enableMultiline(); ob.addToPage(p, { x: 40, y: 400, width: 515, height: 110, font: F, borderColor: rgb(.7, .72, .76), borderWidth: 1 });
  const ck = form.createCheckBox('aceito'); ck.addToPage(p, { x: 40, y: 360, width: 18, height: 18, borderColor: rgb(.4, .42, .47), borderWidth: 1 });
  p.drawText('Li e aceito os termos de uso.', { x: 66, y: 365, size: 11, font: F, color: ink });
  /* Página 3: orçamento */
  p = doc.addPage(A4);
  p.drawText('ORÇAMENTO Nº 2025-041', { x: 40, y: 790, size: 20, font: B, color: ink });
  p.drawText('Cliente: Indústria Exemplo Ltda.', { x: 40, y: 768, size: 11, font: F, color: grey });
  const cols = [40, 300, 370, 460], head = ['Descrição', 'Qtd', 'Unitário', 'Total'];
  p.drawRectangle({ x: 40, y: 718, width: 515, height: 24, color: rgb(.93, .94, .96) });
  head.forEach((t, i) => p.drawText(t, { x: cols[i] + 6, y: 726, size: 10, font: B, color: ink }));
  const rows = [['Auditoria de processo', '2', 'R$ 1.800,00', 'R$ 3.600,00'], ['Treinamento (8 horas)', '1', 'R$ 2.400,00', 'R$ 2.400,00'], ['Relatório técnico', '3', 'R$ 650,00', 'R$ 1.950,00'], ['Visita técnica', '2', 'R$ 400,00', 'R$ 800,00']];
  rows.forEach((r, k) => { const yy = 694 - k * 26; r.forEach((t, i) => p.drawText(t, { x: cols[i] + 6, y: yy, size: 10.5, font: F, color: ink })); p.drawLine({ start: { x: 40, y: yy - 8 }, end: { x: 555, y: yy - 8 }, thickness: .5, color: rgb(.85, .86, .89) }); });
  p.drawText('Total geral', { x: 370, y: 570, size: 12, font: B, color: ink }); p.drawText('R$ 8.750,00', { x: 460, y: 570, size: 12, font: B, color: ink });
  /* Página 4: rotação nativa */
  p = doc.addPage([841.89, 595.28]); p.setRotation(degrees(90));
  p.drawText('Página com rotação nativa de 90°', { x: 50, y: 520, size: 22, font: B, color: ink });
  p.drawText('Use para testar anotações e assinatura em páginas giradas.', { x: 50, y: 492, size: 12, font: F, color: grey });
  p.drawRectangle({ x: 50, y: 300, width: 300, height: 120, borderColor: rgb(.15, .39, .92), borderWidth: 2 });
  return doc.save();
}

/* ===== Ferramentas em janelas ===== */
function refreshDecor() { S.pages.forEach(p => renderOverlay(p)); }
function openWatermark() {
  const w = S.wm || { text: '', size: 90, opacity: .18, color: '#888888' };
  openSheet('Marca d’água', (b, close, api) => {
    const t = h('input', { type: 'text', placeholder: 'Ex.: CONFIDENCIAL' }); t.value = w.text;
    const sz = h('input', { type: 'range', min: 30, max: 200, value: w.size }), op = h('input', { type: 'range', min: 5, max: 60, value: Math.round(w.opacity * 100) });
    let col = w.color;
    b.append(h('label', { class: 'fld' }, h('span', {}, 'Texto'), t), h('label', { class: 'fld' }, h('span', {}, 'Tamanho'), sz), h('label', { class: 'fld' }, h('span', {}, 'Opacidade'), op));
    const cs = h('div', { class: 'colors' }); const dc = () => { cs.textContent = ''; ['#888888', '#e5322d', '#2563eb', '#16a34a', '#000000'].forEach(c => cs.append(h('button', { class: 'swatch' + (c === col ? ' on' : ''), style: { background: c }, onclick: () => { col = c; dc(); } }))); }; dc();
    b.append(h('div', { class: 'fld' }, h('span', {}, 'Cor')), cs, h('p', { class: 'hint' }, 'Aplicada em todas as páginas, na diagonal.'));
    sheetFooter(api, h('button', { class: 'btn danger', onclick: () => { if (S.wm) markDirty(); S.wm = null; refreshDecor(); close(); } }, 'Remover'),
      h('button', { class: 'btn primary', onclick: () => { S.wm = t.value.trim() ? { text: t.value.trim(), size: +sz.value, opacity: +op.value / 100, color: col } : null; markDirty(); refreshDecor(); close(); } }, 'Aplicar'));
  });
}
function openHeaderFooter() {
  const f = { ...S.hf };
  openSheet('Cabeçalho, rodapé e numeração', (b, close, api) => {
    const sel = (opts, val) => { const s = h('select', {}, ...opts.map(([v, l]) => h('option', { value: v }, l))); s.value = val; return s; };
    const al = [['left', 'Esquerda'], ['center', 'Centro'], ['right', 'Direita']];
    const hd = h('input', { type: 'text', value: f.header, placeholder: 'Texto do cabeçalho' }), ha = sel(al, f.hAlign);
    const ft = h('input', { type: 'text', value: f.footer, placeholder: 'Texto do rodapé' }), fa = sel(al, f.fAlign);
    const nf = sel([['none', 'Sem numeração'], ['n', '1'], ['pn', 'Página 1'], ['pnN', 'Página 1 de N'], ['nN', '1 / N']], f.num), np = sel(al, f.nPos);
    const sz = h('input', { type: 'number', min: 6, max: 20, value: f.size });
    b.append(
      h('div', { class: 'row' }, h('label', { class: 'fld', style: { flex: 1 } }, h('span', {}, 'Cabeçalho'), hd), h('label', { class: 'fld', style: { width: '120px' } }, h('span', {}, 'Alinhar'), ha)),
      h('div', { class: 'row' }, h('label', { class: 'fld', style: { flex: 1 } }, h('span', {}, 'Rodapé'), ft), h('label', { class: 'fld', style: { width: '120px' } }, h('span', {}, 'Alinhar'), fa)),
      h('div', { class: 'row' }, h('label', { class: 'fld', style: { flex: 1 } }, h('span', {}, 'Numeração de páginas'), nf), h('label', { class: 'fld', style: { width: '120px' } }, h('span', {}, 'Posição'), np)),
      h('label', { class: 'fld', style: { width: '120px' } }, h('span', {}, 'Tamanho da fonte'), sz));
    sheetFooter(api, h('button', { class: 'btn', onclick: close }, 'Cancelar'), h('button', { class: 'btn primary', onclick: () => {
      S.hf = { header: hd.value, hAlign: ha.value, footer: ft.value, fAlign: fa.value, num: nf.value, nPos: np.value, size: clamp(+sz.value || 10, 6, 20) }; markDirty(); refreshDecor(); close();
    } }, 'Aplicar'));
  });
}
function openProps() {
  const m = { ...S.meta };
  openSheet('Propriedades do documento', (b, close, api) => {
    const f = (k, l) => { const i = h('input', { type: 'text', value: m[k] || '' }); i.oninput = () => { m[k] = i.value; }; return h('label', { class: 'fld' }, h('span', {}, l), i); };
    b.append(f('title', 'Título'), f('author', 'Autor'), f('subject', 'Assunto'), f('keywords', 'Palavras-chave (separadas por vírgula)'));
    b.append(h('p', { class: 'hint' }, `${S.pages.length} páginas · gerado por NextPDF`));
    sheetFooter(api, h('button', { class: 'btn', onclick: close }, 'Cancelar'), h('button', { class: 'btn primary', onclick: () => { S.meta = m; markDirty(); close(); toast('Propriedades atualizadas.'); } }, 'Aplicar'));
  });
}
async function openExtract() {
  const v = await askText('Extrair páginas', { label: `Páginas de 1 a ${S.pages.length}. Ex.: 1-3, 5`, placeholder: '1-3, 5', ok: 'Extrair' });
  if (v === null) return; const idx = parseRange(v, S.pages.length);
  if (!idx || !idx.length) return toast('Intervalo inválido.');
  saveSubset(idx.map(i => S.pages[i]), '_extraido');
}
function openExportImage() {
  openSheet('Exportar página como imagem', (b, close) => {
    const pg = curPage(), n = S.pages.indexOf(pg) + 1;
    b.append(h('p', { style: { marginTop: 0 } }, `Página ${n} do documento, com todas as edições.`), h('div', { class: 'list' },
      h('button', { class: 'li', onclick: () => { close(); exportPageImage(pg, 'png'); } }, ic('image'), h('span', {}, 'PNG', h('small', {}, 'Melhor qualidade'))),
      h('button', { class: 'li', onclick: () => { close(); exportPageImage(pg, 'jpg'); } }, ic('image'), h('span', {}, 'JPG', h('small', {}, 'Arquivo menor')))));
  });
}
