'use strict';
/* ===== Ferramentas: tudo roda no próprio aparelho ===== */

/* ----- qpdf (WebAssembly): criptografia, reparo e compactação ----- */
let _qpdf = null;
function loadQpdf() {
  return _qpdf || (_qpdf = (async () => {
    if (typeof window.Module !== 'function') await new Promise((res, rej) => { const s = h('script', { src: 'vendor/qpdf.js' }); s.onload = res; s.onerror = () => rej(new Error('Não foi possível carregar esta ferramenta.')); document.head.append(s); });
    return window.Module;
  })().catch(e => { _qpdf = null; throw e; }));
}
/** Executa o qpdf. Devolve {code, out, log}; code 3 = concluído com avisos. */
async function qpdf(bytes, args, output = true) {
  /* este módulo só escreve no console: as mensagens são lidas de lá enquanto ele roda */
  const make = await loadQpdf(), log = [], keep = { log: console.log, warn: console.warn, error: console.error }, cap = (...a) => { log.push(a.join(' ')); };
  let m, code; try {
    console.log = console.warn = console.error = cap; m = await make({ noInitialRun: true, locateFile: () => 'vendor/qpdf.wasm' });
    m.FS.writeFile('/in.pdf', bytes); code = m.callMain(['/in.pdf', ...args, ...(output ? ['/out.pdf'] : [])]);
  } catch (e) { if (!m) throw new Error('Não foi possível carregar esta ferramenta.'); code = e && typeof e.status === 'number' ? e.status : 2; } finally { Object.assign(console, keep); }
  let out = null; if (output) try { out = m.FS.readFile('/out.pdf'); } catch (e) { }
  return { code: code || 0, out, log: log.join('\n') };
}
/** Tira a criptografia de um PDF que o usuário já conseguiu abrir. */
async function decryptPdf(bytes, pw = '') { const r = await qpdf(bytes, ['--decrypt', '--password=' + pw, '--']); if (!r.out || (r.code !== 0 && r.code !== 3)) throw new Error('Não foi possível remover a proteção deste PDF.'); return r.out; }

/* ----- entrada e resultado ----- */
const baseName = n => safeName(String(n).replace(/\.[a-z0-9]{2,5}$/i, ''));
const fmtSize = n => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB');
/** Pergunta se a ferramenta usa o documento aberto ou outro arquivo. Devolve 'cur', um File ou null. */
function chooseInput(title) {
  if (!curTab) return pickFiles('application/pdf,.pdf').then(l => l[0] || null);
  return new Promise(res => {
    let v = null, wait = false;
    openSheet(title, (b, close) => b.append(h('div', { class: 'list' },
      h('button', { class: 'li', onclick: () => { v = 'cur'; close(); } }, ic('file-text'), h('span', {}, 'Documento aberto', h('small', {}, S.name))),
      h('button', { class: 'li', onclick: () => { wait = true; const p = pickFiles('application/pdf,.pdf'); close(); p.then(l => res(l[0] || null)); } }, ic('folder-open'), h('span', {}, 'Escolher outro PDF', h('small', {}, 'Do aparelho'))))),
      { onclose: () => { if (!wait) res(v); } });
  });
}
/** Entrada já pronta para processar: {bytes, name, doc}. Pede a senha se precisar e trabalha com a cópia sem criptografia. */
async function readInput(title) {
  const c = await chooseInput(title); if (!c) return null;
  if (c === 'cur') { const name = S.name, bytes = await busy('Preparando documento…', () => buildPdf()); return { bytes, name, doc: await openPdf(bytes, name) }; }
  return busy('Abrindo PDF…', async () => {
    let bytes = new Uint8Array(await c.arrayBuffer()), doc = await openPdf(bytes, c.name); const perms = await doc.getPermissions().catch(() => null);
    if (perms && (!perms.includes(16) || (!perms.includes(8) && !perms.includes(32)))) throw new Error('O autor deste PDF bloqueou alterações e cópia. Se você tem a senha de permissões, use Desbloquear PDF antes.');
    if (hasEncrypt(bytes)) { bytes = await decryptPdf(bytes, doc._pw || ''); doc.destroy(); doc = await openPdf(bytes, c.name); }
    return { bytes, name: c.name, doc };
  });
}
async function openBytes(bytes, name) { await openAsTab(async () => { const id = await addSourceBytes(bytes, name); return { pages: await pageRecords(id), name }; }); }
/** Tela final de cada ferramenta. */
function doneSheet({ title, name, data, mime = 'application/pdf', info = '', extra }) {
  openSheet(title, (b, close, api) => {
    b.append(h('div', { class: 'done' }, ic('check-circle-2'), h('div', {}, h('b', {}, name), h('small', {}, fmtSize(data.length) + (info ? ' · ' + info : '')))));
    if (extra) extra(b);
    sheetFooter(api, mime === 'application/pdf' ? h('button', { class: 'btn', onclick: () => { closeSheets(); guard('Abrindo PDF…', () => openBytes(data, name)); } }, 'Abrir no editor') : null,
      h('button', { class: 'btn primary', onclick: () => saveFile(name, data, mime) }, ic('download'), 'Salvar'));
    refreshIcons();
  }, { sticky: true });
}
const run = fn => async () => { try { await fn(); } catch (e) { console.error(e); toast(e.message || 'Não foi possível concluir.', 5500); } };
const field = (label, el, hint) => h('label', { class: 'fld' }, h('span', {}, label), el, hint ? h('small', { class: 'hint' }, hint) : null);
const pick1 = (opts, cur) => { const box = h('div', { class: 'opts' }); box.value = cur; opts.forEach(([v, t, d]) => { const e = h('button', { class: 'opt' + (v === cur ? ' on' : ''), type: 'button', onclick: () => { box.value = v; [...box.children].forEach(q => q.classList.toggle('on', q === e)); box.onpick && box.onpick(v); } }, h('b', {}, t), d ? h('small', {}, d) : null); box.append(e); }); return box; };
const check = (label, on, small) => { const c = h('input', { type: 'checkbox', class: 'sw-i', role: 'switch' }); c.checked = on; const r = h('label', { class: 'cfg-r plain' }, h('span', { class: 'cfg-t' }, label, small ? h('small', {}, small) : null), c); r.box = c; return r; };

/* ===== PDF para Excel ===== */
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
async function toolExcel() {
  const inp = await readInput('PDF para Excel'); if (!inp) return; const n = inp.doc.numPages;
  openSheet('PDF para Excel', (b, close, api) => {
    const pages = h('input', { type: 'text', placeholder: 'todas', inputmode: 'text' }), mode = pick1([['pages', 'Uma planilha por página', 'Mais fiel ao PDF'], ['one', 'Tudo em uma planilha', 'Bom para listas longas']], 'pages'), vals = check('Reconhecer números e datas', true, 'Permite somar e filtrar no Excel. Códigos com zero à esquerda continuam como texto');
    b.append(h('p', { class: 'hint', style: { marginTop: 0 } }, inp.name + ' · ' + n + (n === 1 ? ' página' : ' páginas')), n > 1 ? field('Planilhas', mode) : null, n > 1 ? field('Páginas', pages, 'Exemplo: 1-3, 5') : null, vals,
      h('p', { class: 'hint' }, 'Mantém colunas, células mescladas, bordas, cores, fontes e imagens. Fórmulas não existem no PDF, então entram só os resultados.'));
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => {
      const idx = pages.value.trim() ? (parseRange(pages.value, n) || []) : null; if (idx && !idx.length) throw new Error('Confira as páginas. Exemplo: 1-3, 5');
      const R = await busy('Convertendo…', async () => { const r = await pdfToSheets(inp.doc, { idx: idx || undefined, mode: mode.value, values: vals.box.checked, onPage: (i, t) => { const m = $('#busyMsg') || $('#busy span'); if (m) m.textContent = `Convertendo página ${i} de ${t}…`; } }); return r; });
      const cells = R.sheets.reduce((a, s) => a + s.cells.length, 0);
      if (!cells) throw new Error(R.scanned ? 'Este PDF é uma imagem escaneada, sem texto para converter. O reconhecimento de texto (OCR) ainda não está disponível.' : 'Não encontrei texto para converter neste PDF.');
      const data = await busy('Gravando o Excel…', async () => writeXlsx(R.sheets)); close();
      doneSheet({ title: 'Excel pronto', name: baseName(inp.name) + '.xlsx', data, mime: XLSX_MIME, info: `${R.sheets.length} planilha${R.sheets.length === 1 ? '' : 's'} · ${cells} células`, extra: q => {
        if (R.scanned) q.append(h('p', { class: 'warn' }, R.scanned === 1 ? 'Uma página é imagem escaneada e ficou sem texto.' : R.scanned + ' páginas são imagens escaneadas e ficaram sem texto.'));
        sheetPreview(q, R.sheets); q.append(h('p', { class: 'hint' }, 'Confira os valores antes de usar, principalmente em tabelas sem linhas.')); } });
    }) }, 'Converter'));
  });
}
/** Prévia da planilha, desenhada a partir dos mesmos dados do arquivo. */
function sheetPreview(box, list) {
  const area = h('div', { class: 'xprev' }), tabs2 = h('div', { class: 'chips' });
  const draw = i => {
    const s = list[i], W = s.xs[s.nc] - s.xs[0], k = Math.max(.4, Math.min(1.2, (area.clientWidth || 330) / W)), pg = h('div', { class: 'xpg' }); [...tabs2.children].forEach((c, j) => c.classList.toggle('on', j === i));
    Object.assign(pg.style, { width: W + 'px', height: (s.ys[s.nr] - s.ys[0]) + 'px', transform: `scale(${k})` });
    const bd = e => (e ? `${Math.max(.6, Math.min(3, e.w))}px ${e.d ? 'dashed' : 'solid'} ${e.c}` : ''); let n = 0;
    for (let r = 0; r < s.nr; r++) for (let c = 0; c < s.nc && n < 6000; c++) {
      const q = s.grid[r][c], mg = q && (q.r1 > q.r0 || q.c1 > q.c0); if (mg && (q.r0 !== r || q.c0 !== c)) continue;
      const r1 = mg ? Math.min(q.r1, s.nr - 1) : r, c1 = mg ? Math.min(q.c1, s.nc - 1) : c, f = s.bg[r][c], bs = [s.hb[r][c], s.vb[r][c1 + 1], s.hb[r1 + 1][c], s.vb[r][c]], txt = q && q.lines; if (!txt && !f && !bs.some(Boolean)) continue; n++;
      const e = h('div', { class: 'xc' }); Object.assign(e.style, { left: s.xs[c] - s.xs[0] + 'px', top: s.ys[r] - s.ys[0] + 'px', width: s.xs[c1 + 1] - s.xs[c] + 'px', height: s.ys[r1 + 1] - s.ys[r] + 'px', background: f || '', borderTop: bd(bs[0]), borderRight: bd(bs[1]), borderBottom: bd(bs[2]), borderLeft: bd(bs[3]) });
      if (txt) {
        const ch = q.lines[0].ch.find(z => !z.sp), fo = excelFont(ch.f), t = h('span', {}, q.text); Object.assign(t.style, { fontSize: ch.s + 'px', color: ch.c, fontWeight: fo.b ? 700 : 400, fontStyle: fo.i ? 'italic' : 'normal', fontFamily: /Times|Cambria|Georgia|Garamond/.test(fo.name) ? '"NN Serif"' : /Courier|Consolas/.test(fo.name) ? '"NN Mono"' : '"NN Sans"', textAlign: q.al });
        if (q.rot) { t.style.writingMode = 'vertical-rl'; if (q.rot === 90) t.style.transform = 'rotate(180deg)'; }
        Object.assign(e.style, { justifyContent: { left: 'flex-start', right: 'flex-end', center: 'center' }[q.al], alignItems: { top: 'flex-start', bottom: 'flex-end', center: 'center' }[q.va], paddingLeft: q.al === 'left' ? 2 + (q.ind || 0) * 6 + 'px' : '1px', paddingRight: q.al === 'right' ? 2 + (q.ind || 0) * 6 + 'px' : '1px' }); e.append(t);
      }
      pg.append(e);
    }
    (s.pics || []).forEach(p => { const im = h('img', { src: URL.createObjectURL(new Blob([p.bytes], { type: 'image/png' })), alt: '' }); im.onload = () => URL.revokeObjectURL(im.src); Object.assign(im.style, { left: p.x0 - s.xs[0] + 'px', top: p.y0 - s.ys[0] + 'px', width: p.x1 - p.x0 + 'px', height: p.y1 - p.y0 + 'px' }); pg.append(im); });
    const hold = h('div', {}); Object.assign(hold.style, { width: W * k + 'px', height: (s.ys[s.nr] - s.ys[0]) * k + 'px' }); hold.append(pg); area.textContent = ''; area.append(hold); area.scrollTop = area.scrollLeft = 0;
  };
  if (list.length > 1) { list.forEach((s, i) => tabs2.append(h('button', { class: 'chip', onclick: () => draw(i) }, s.name))); box.append(tabs2); }
  box.append(area); requestAnimationFrame(() => draw(0));
}

/* ===== PDF para imagens ===== */
async function toolImages() {
  const inp = await readInput('PDF para imagens'); if (!inp) return; const n = inp.doc.numPages;
  openSheet('PDF para imagens', (b, close, api) => {
    const fmt = pick1([['jpg', 'JPG', 'Arquivo menor'], ['png', 'PNG', 'Sem perda']], 'jpg'), dpi = pick1([[110, 'Tela'], [200, 'Impressão'], [300, 'Alta']], 200), pages = h('input', { type: 'text', placeholder: 'todas' });
    b.append(field('Formato', fmt), field('Qualidade', dpi), n > 1 ? field('Páginas', pages, 'Exemplo: 1-3, 5') : null);
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => {
      const idx = pages.value.trim() ? (parseRange(pages.value, n) || []) : [...Array(n).keys()]; if (!idx.length) throw new Error('Confira as páginas. Exemplo: 1-3, 5'); const files = {}, nm = baseName(inp.name);
      await busy('Gerando imagens…', async () => { for (const i of idx) { const p = await inp.doc.getPage(i + 1), v0 = p.getViewport({ scale: 1 }), k = Math.min(dpi.value / 72, 6000 / Math.max(v0.width, v0.height)), v = p.getViewport({ scale: k }), cv = document.createElement('canvas'); cv.width = Math.round(v.width); cv.height = Math.round(v.height); const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); await p.render({ canvasContext: c, viewport: v }).promise; const bl = await new Promise(r => cv.toBlob(r, fmt.value === 'png' ? 'image/png' : 'image/jpeg', .92)); files[`${nm}_${String(i + 1).padStart(String(n).length, '0')}.${fmt.value}`] = new Uint8Array(await bl.arrayBuffer()); cv.width = 1; } });
      const k = Object.keys(files); close(); if (k.length === 1) doneSheet({ title: 'Imagem pronta', name: k[0], data: files[k[0]], mime: fmt.value === 'png' ? 'image/png' : 'image/jpeg' });
      else doneSheet({ title: 'Imagens prontas', name: nm + '_imagens.zip', data: fflate.zipSync(files, { level: 0 }), mime: 'application/zip', info: k.length + ' imagens' });
    }) }, 'Converter'));
  });
}

/* ===== Dividir ===== */
async function subPdf(src, idx) { const o = await PDFDocument.create(); (await o.copyPages(src, idx)).forEach(p => o.addPage(p)); relinkForm(o, [src]); return o.save({ updateFieldAppearances: false }); }
async function toolSplit() {
  const inp = await readInput('Dividir PDF'); if (!inp) return; const n = inp.doc.numPages; if (n < 2) throw new Error('Este PDF tem uma página só.');
  openSheet('Dividir PDF', (b, close, api) => {
    const how = pick1([['ranges', 'Por intervalos', 'Um arquivo para cada intervalo'], ['every', 'A cada tantas páginas', 'Partes do mesmo tamanho'], ['each', 'Página por página', n + ' arquivos']], 'ranges'), rg = h('input', { type: 'text', value: `1-${Math.ceil(n / 2)}, ${Math.ceil(n / 2) + 1}-${n}` }), ev = h('input', { type: 'number', min: 1, max: n - 1, value: Math.min(2, n - 1) });
    const f1 = field('Intervalos', rg, 'Separe por vírgula. Este PDF tem ' + n + ' páginas'), f2 = field('Páginas em cada arquivo', ev); f2.hidden = true; how.onpick = v => { f1.hidden = v !== 'ranges'; f2.hidden = v !== 'every'; }; b.append(field('Como dividir', how), f1, f2);
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => {
      let g; if (how.value === 'ranges') { g = rg.value.split(/[,;]/).map(s => s.trim()).filter(Boolean).map(s => ({ s, i: (parseRange(s, n) || []) })); if (!g.length || g.some(q => !q.i.length)) throw new Error('Confira os intervalos. Exemplo: 1-3, 4-' + n); }
      else { const k = how.value === 'each' ? 1 : clamp(+ev.value || 1, 1, n); g = []; for (let i = 0; i < n; i += k) { const e = Math.min(n, i + k); g.push({ s: k === 1 ? String(i + 1) : `${i + 1}-${e}`, i: [...Array(e - i).keys()].map(q => q + i) }); } }
      const nm = baseName(inp.name), files = {}; await busy('Dividindo…', async () => { const src = await PDFDocument.load(inp.bytes, { updateMetadata: false }); for (const q of g) { let k = `${nm}_pag_${q.s.replace(/\s/g, '')}.pdf`, j = 2; while (files[k]) k = `${nm}_pag_${q.s.replace(/\s/g, '')}_${j++}.pdf`; files[k] = await subPdf(src, q.i); } });
      const k = Object.keys(files); close(); if (k.length === 1) doneSheet({ title: 'PDF pronto', name: k[0], data: files[k[0]] }); else doneSheet({ title: 'PDFs prontos', name: nm + '_dividido.zip', data: fflate.zipSync(files, { level: 0 }), mime: 'application/zip', info: k.length + ' arquivos' });
    }) }, 'Dividir'));
  });
}

/* ===== Comprimir ===== */
/** Desfaz os filtros que vêm antes do JPEG (ASCII85, ASCIIHex e Flate). */
function unwrap(data, filters) {
  for (const f of filters) {
    if (f === 'FlateDecode') data = fflate.unzlibSync(data);
    else if (f === 'ASCIIHexDecode') { const s = new TextDecoder('latin1').decode(data).replace(/>[\s\S]*$/, '').replace(/\s/g, ''); data = new Uint8Array(s.length + 1 >> 1).map((_, i) => parseInt(s.substr(i * 2, 2).padEnd(2, '0'), 16)); }
    else if (f === 'ASCII85Decode') {
      const out = new Uint8Array(data.length); let n = 0, k = 0, v = 0;
      for (const c of data) { if (c === 126) break; if (c === 122 && !k) { out.fill(0, n, n += 4); continue; } if (c < 33 || c > 117) continue; v = v * 85 + c - 33; if (++k === 5) { out[n++] = v / 16777216; out[n++] = v >>> 16; out[n++] = v >>> 8; out[n++] = v; k = v = 0; } }
      if (k) { for (let i = k; i < 5; i++) v = v * 85 + 84; const q = [v / 16777216, v >>> 16, v >>> 8, v]; for (let i = 0; i < k - 1; i++) out[n++] = q[i]; } data = out.slice(0, n);
    } else throw new Error('filtro ' + f);
  }
  return data;
}
async function shrinkImages(doc, max, q) {
  const N = PDFLib.PDFName.of, ctx = doc.context; let done = 0;
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFLib.PDFRawStream)) continue; const d = o.dict; if (d.lookup(N('Subtype')) !== N('Image') || d.has(N('ImageMask')) || d.has(N('Decode')) || d.has(N('Mask'))) continue;
    const W = d.lookup(N('Width')).asNumber(), H = d.lookup(N('Height')).asNumber(), bpc = d.lookup(N('BitsPerComponent')), old = o.contents.length; if (old < 12000 || W * H < 10000 || (bpc && bpc.asNumber() !== 8)) continue;
    let cs = d.lookup(N('ColorSpace')), nc = 0; if (cs === N('DeviceRGB')) nc = 3; else if (cs === N('DeviceGray')) nc = 1; else if (cs instanceof PDFLib.PDFArray) { const t = cs.lookup(0); if (t === N('ICCBased')) { const k = cs.lookup(1).dict.lookup(N('N')); nc = k ? k.asNumber() : 0; } else if (t === N('CalRGB')) nc = 3; else if (t === N('CalGray')) nc = 1; } if (nc !== 1 && nc !== 3) continue;
    let fl = d.lookup(N('Filter')); let src = o.contents; if (fl instanceof PDFLib.PDFArray) { const l = fl.asArray().map(x => x); if (!l.length) continue; fl = l.pop(); if (l.length) try { src = unwrap(src, l.map(x => x.asString().slice(1))); } catch (e) { continue; } }
    try {
      let bm; if (fl === N('DCTDecode')) bm = await createImageBitmap(new Blob([src], { type: 'image/jpeg' }));
      else if (fl === N('FlateDecode')) {
        let raw = fflate.unzlibSync(src), dp = d.lookup(N('DecodeParms')); if (dp instanceof PDFLib.PDFArray) dp = dp.lookup(dp.size() - 1); const pr = dp && dp.lookup && dp.lookup(N('Predictor')) ? dp.lookup(N('Predictor')).asNumber() : 1; if (pr === 2) continue; const bp = nc, rl = W * nc;
        if (pr >= 10) { const out = new Uint8Array(rl * H); for (let y = 0; y < H; y++) { const t = raw[y * (rl + 1)], s = y * (rl + 1) + 1, w = y * rl; for (let x = 0; x < rl; x++) { const a = x >= bp ? out[w + x - bp] : 0, u = y ? out[w + x - rl] : 0, ul = y && x >= bp ? out[w + x - rl - bp] : 0; let v = raw[s + x]; if (t === 1) v += a; else if (t === 2) v += u; else if (t === 3) v += (a + u) >> 1; else if (t === 4) { const p = a + u - ul, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - ul); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : ul; } out[w + x] = v; } } raw = out; }
        if (raw.length < rl * H) continue; const id = new ImageData(W, H); for (let i = 0, j = 0; i < W * H; i++) { id.data[i * 4] = raw[j]; id.data[i * 4 + 1] = raw[nc === 3 ? j + 1 : j]; id.data[i * 4 + 2] = raw[nc === 3 ? j + 2 : j]; id.data[i * 4 + 3] = 255; j += nc; } bm = await createImageBitmap(id);
      } else continue;
      const k = Math.min(1, max / Math.max(W, H)), cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(H * k)); const c = cv.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(bm, 0, 0, cv.width, cv.height); if (bm.close) bm.close();
      const bl = await new Promise(r => cv.toBlob(r, 'image/jpeg', q)), nb = new Uint8Array(await bl.arrayBuffer()); if (nb.length > old * .9) { cv.width = 1; continue; }
      const nd = ctx.obj({}); for (const [a, v] of d.entries()) nd.set(a, v); nd.set(N('Filter'), N('DCTDecode')); nd.delete(N('DecodeParms')); nd.set(N('ColorSpace'), N('DeviceRGB')); nd.set(N('BitsPerComponent'), ctx.obj(8)); nd.set(N('Width'), ctx.obj(cv.width)); nd.set(N('Height'), ctx.obj(cv.height)); nd.delete(N('Length')); ctx.assign(ref, PDFLib.PDFRawStream.of(nd, nb)); cv.width = 1; done++;
    } catch (e) { console.warn('imagem mantida', e); }
  }
  return done;
}
async function compressPdf(bytes, level) {
  const [max, q] = { low: [2400, .82], mid: [1650, .68], high: [1050, .45] }[level]; let best = bytes, imgs = 0;
  try { const d = await PDFDocument.load(bytes, { updateMetadata: false }); imgs = await shrinkImages(d, max, q); const o = await d.save({ useObjectStreams: true, updateFieldAppearances: false }); if (o.length < best.length) best = o; } catch (e) { console.warn(e); }
  for (const src of best === bytes ? [bytes] : [best]) { const r = await qpdf(src, ['--object-streams=generate', '--compress-streams=y', '--recompress-flate', '--compression-level=9', '--remove-unreferenced-resources=yes', '--']); if (r.out && (r.code === 0 || r.code === 3) && r.out.length < best.length) best = r.out; }
  return { out: best, imgs };
}
async function toolCompress() {
  const inp = await readInput('Comprimir PDF'); if (!inp) return;
  openSheet('Comprimir PDF', (b, close, api) => {
    const lv = pick1([['low', 'Leve', 'Melhor qualidade, reduz menos'], ['mid', 'Recomendada', 'Boa para enviar e imprimir'], ['high', 'Máxima', 'Imagens com qualidade menor']], 'mid'); b.append(h('p', { class: 'hint', style: { marginTop: 0 } }, inp.name + ' · ' + fmtSize(inp.bytes.length)), field('Compressão', lv), h('p', { class: 'hint' }, 'O texto continua nítido e selecionável. A redução vem quase toda das imagens.'));
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => {
      const r = await busy('Comprimindo…', () => compressPdf(inp.bytes, lv.value)), p = Math.round((1 - r.out.length / inp.bytes.length) * 100); if (p < 2) { toast('Este PDF já está compacto. Não há o que reduzir neste nível.', 4500); return; }
      close(); doneSheet({ title: 'PDF comprimido', name: baseName(inp.name) + '_comprimido.pdf', data: r.out, info: `${p}% menor (era ${fmtSize(inp.bytes.length)})` });
    }) }, 'Comprimir'));
  });
}

/* ===== Reparar ===== */
async function toolRepair() {
  const [f] = await pickFiles('application/pdf,.pdf'); if (!f) return;
  const r = await busy('Reparando…', async () => {
    const bytes = new Uint8Array(await f.arrayBuffer()), q = await qpdf(bytes, ['--object-streams=generate', '--']); if (hasEncrypt(bytes) && /password/i.test(q.log)) throw new Error('Este PDF tem senha. Use Desbloquear PDF antes de reparar.');
    if (!q.out || !q.out.length) try { q.out = await (await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false })).save({ updateFieldAppearances: false }); q.code = 3; } catch (e) { console.warn(e); }   // segunda tentativa: varre o arquivo objeto por objeto
    if (!q.out || !q.out.length) throw new Error('O arquivo está danificado demais para recuperar.');
    let n = 0; try { const d = await pdfjsLib.getDocument({ data: q.out.slice(), isEvalSupported: false }).promise; n = d.numPages; await d.getPage(1); d.destroy(); } catch (e) { } if (!n) throw new Error('O arquivo está danificado demais para recuperar.'); return { out: q.out, n, bad: q.code === 3 };
  });
  doneSheet({ title: r.bad ? 'PDF reparado' : 'PDF verificado', name: baseName(f.name) + '_reparado.pdf', data: r.out, info: `${r.n} página${r.n === 1 ? '' : 's'}`, extra: b => b.append(h('p', { class: 'hint' }, r.bad ? 'Havia erros na estrutura do arquivo e eles foram corrigidos. Confira se todas as páginas estão completas.' : 'Não encontrei erros na estrutura. O arquivo foi regravado mesmo assim.')) });
}

/* ===== Proteger e desbloquear ===== */
async function toolProtect() {
  const inp = await readInput('Proteger PDF'); if (!inp) return;
  openSheet('Proteger PDF', (b, close, api) => {
    const pw = (l, ac) => h('input', { type: 'password', autocomplete: ac || 'new-password', maxlength: 60, 'aria-label': l }), a = pw('Senha'), a2 = pw('Repetir senha'), o = pw('Senha de permissões'), pr = check('Permitir imprimir', true), cp = check('Permitir copiar texto', true), md = check('Permitir alterar', true), fo = field('Senha de permissões', o, 'Diferente da senha para abrir. Só com ela os bloqueios podem ser removidos'); fo.hidden = true;
    const up = () => { fo.hidden = pr.box.checked && cp.box.checked && md.box.checked; }; [pr, cp, md].forEach(q => { q.box.onchange = up; });
    b.append(h('p', { class: 'hint', style: { marginTop: 0 } }, inp.name), field('Senha para abrir', a), field('Repetir a senha', a2), pr, cp, md, h('div', { style: { height: '12px' } }), fo, h('p', { class: 'hint' }, 'Criptografia AES de 256 bits. Guarde a senha: sem ela não há como abrir o arquivo.'));
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => {
      const lim = !fo.hidden; if (!a.value && !lim) throw new Error('Digite uma senha.'); if (a.value !== a2.value) throw new Error('As senhas não são iguais.'); if (lim && !o.value) throw new Error('Digite a senha de permissões.'); if (lim && o.value === a.value) throw new Error('A senha de permissões precisa ser diferente da senha para abrir.');
      const own = lim ? o.value : a.value, r = await busy('Protegendo…', () => qpdf(inp.bytes, ['--encrypt', '--user-password=' + a.value, '--owner-password=' + own, '--bits=256', '--print=' + (pr.box.checked ? 'full' : 'none'), '--extract=' + (cp.box.checked ? 'y' : 'n'), '--modify=' + (md.box.checked ? 'all' : 'none'), '--', '--']));
      if (!r.out || (r.code !== 0 && r.code !== 3)) throw new Error('Não foi possível proteger este PDF.'); close(); doneSheet({ title: 'PDF protegido', name: baseName(inp.name) + '_protegido.pdf', data: r.out, info: a.value ? 'pede senha para abrir' : 'com bloqueios' });
    }) }, 'Proteger'));
  }, { sticky: true });
}
async function toolUnlock() {
  const [f] = await pickFiles('application/pdf,.pdf'); if (!f) return; const bytes = new Uint8Array(await f.arrayBuffer()); if (!hasEncrypt(bytes)) return toast('Este PDF não tem proteção.');
  const doc = await busy('Abrindo PDF…', () => openPdf(bytes, f.name)); let pw = doc._pw || ''; doc.destroy();
  const show = async p => { const r = await qpdf(bytes, ['--show-encryption', '--password=' + p], false); return { ok: r.code === 0 || r.code === 3, owner: /is owner password/i.test(r.log), limited: /not allowed/i.test(r.log) }; };
  let s = await busy('Verificando…', () => show(pw));
  /* bloqueios de cópia, impressão ou alteração: só com a senha de quem protegeu */
  while (s.limited && !s.owner) { const v = await askText('Senha de permissões', { label: 'O autor limitou o que pode ser feito neste PDF. Digite a senha de permissões para remover os bloqueios.', type: 'password', ok: 'Continuar' }); if (v === null) return; const t = await busy('Verificando…', () => show(v)); if (t.ok && t.owner) { s = t; pw = v; } else toast('Senha incorreta.'); }
  const out = await busy('Removendo a proteção…', () => decryptPdf(bytes, pw)); doneSheet({ title: 'PDF desbloqueado', name: baseName(f.name) + '_sem_senha.pdf', data: out, info: 'abre sem senha' });
}

/* ===== Recortar ===== */
async function toolCrop() {
  const inp = await readInput('Recortar PDF'); if (!inp) return; const n = inp.doc.numPages;
  openSheet('Recortar PDF', (b, close, api) => {
    let no = 0; const R = { l: .05, t: .05, r: .95, b: .95 }, cv = h('canvas'), fr = h('div', { class: 'cropf' }), wrap = h('div', { class: 'cropw' }, cv, fr), lab = h('span', { class: 'opt-lbl' });
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach(k => { const g = h('i', { class: 'cg c-' + k }); g.dataset.k = k; fr.append(g); });
    const lay = () => Object.assign(fr.style, { left: R.l * 100 + '%', top: R.t * 100 + '%', width: (R.r - R.l) * 100 + '%', height: (R.b - R.t) * 100 + '%' });
    const draw = async () => { const p = await inp.doc.getPage(no + 1), v0 = p.getViewport({ scale: 1 }), W = Math.min(wrap.parentElement.clientWidth || 340, 460), Hm = Math.max(220, innerHeight * .46), k = Math.min(W / v0.width, Hm / v0.height), v = p.getViewport({ scale: k * 2 }); cv.width = v.width; cv.height = v.height; Object.assign(wrap.style, { width: v.width / 2 + 'px', height: v.height / 2 + 'px' }); const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); lab.textContent = `Página ${no + 1} de ${n}`; await p.render({ canvasContext: c, viewport: v }).promise; };
    fr.onpointerdown = e => { e.preventDefault(); fr.setPointerCapture(e.pointerId); const k = e.target.dataset.k || 'move', o = { ...R }, x0 = e.clientX, y0 = e.clientY, r = wrap.getBoundingClientRect(), M = .06;
      const mv = q => { const dx = (q.clientX - x0) / r.width, dy = (q.clientY - y0) / r.height; if (k === 'move') { const w = o.r - o.l, hh = o.b - o.t; R.l = clamp(o.l + dx, 0, 1 - w); R.t = clamp(o.t + dy, 0, 1 - hh); R.r = R.l + w; R.b = R.t + hh; } else { if (k.includes('w')) R.l = clamp(o.l + dx, 0, R.r - M); if (k.includes('e')) R.r = clamp(o.r + dx, R.l + M, 1); if (k.includes('n')) R.t = clamp(o.t + dy, 0, R.b - M); if (k.includes('s')) R.b = clamp(o.b + dy, R.t + M, 1); } lay(); };
      const up = () => { fr.removeEventListener('pointermove', mv); fr.removeEventListener('pointerup', up); fr.removeEventListener('pointercancel', up); }; fr.addEventListener('pointermove', mv); fr.addEventListener('pointerup', up); fr.addEventListener('pointercancel', up); };
    const auto = () => { const c = cv.getContext('2d'), d = c.getImageData(0, 0, cv.width, cv.height).data, W = cv.width, H = cv.height; let l = W, t = H, r = 0, bt = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > bt) bt = y; } } if (r <= l) return toast('Página em branco.'); const m = W * .015; R.l = Math.max(0, (l - m) / W); R.r = Math.min(1, (r + m) / W); R.t = Math.max(0, (t - m) / H); R.b = Math.min(1, (bt + m) / H); lay(); };
    const all = pick1([['all', 'Todas as páginas'], ['one', 'Só esta página']], 'all'), nav = d => () => { no = clamp(no + d, 0, n - 1); draw(); };
    b.append(h('div', { class: 'cropo' }, wrap), h('div', { class: 'prow', style: { justifyContent: 'center', margin: '10px 0 14px' } }, n > 1 ? h('button', { class: 'pb', 'aria-label': 'Página anterior', onclick: nav(-1) }, ic('chevron-left')) : null, lab, n > 1 ? h('button', { class: 'pb', 'aria-label': 'Próxima página', onclick: nav(1) }, ic('chevron-right')) : null, h('button', { class: 'chip', onclick: auto }, 'Tirar margens')), n > 1 ? field('Aplicar em', all) : null, h('p', { class: 'hint' }, 'O recorte esconde o que fica de fora, mas não apaga do arquivo. Para remover de verdade, use Apagar conteúdo.'));
    sheetFooter(api, h('button', { class: 'btn primary block', onclick: run(async () => {
      const out = await busy('Recortando…', async () => { const d = await PDFDocument.load(inp.bytes, { updateMetadata: false }); for (const i of n > 1 && all.value === 'one' ? [no] : [...Array(n).keys()]) { const v = (await inp.doc.getPage(i + 1)).getViewport({ scale: 1 }), p = v.convertToPdfPoint(R.l * v.width, R.t * v.height), q = v.convertToPdfPoint(R.r * v.width, R.b * v.height), x = Math.min(p[0], q[0]), y = Math.min(p[1], q[1]); d.getPage(i).setCropBox(x, y, Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])); } return d.save({ updateFieldAppearances: false }); });
      close(); doneSheet({ title: 'PDF recortado', name: baseName(inp.name) + '_recortado.pdf', data: out });
    }) }, 'Recortar'));
    lay(); requestAnimationFrame(draw);
  }, { sticky: true });
}

/* ===== Ferramentas que abrem no editor ===== */
const inEditor = (title, act) => async () => {
  const c = await chooseInput(title); if (!c) return;
  if (c === 'cur') activateTab(curTab); else await busy('Abrindo PDF…', () => openAsTab(async () => { const id = await addSource(c); return { pages: await pageRecords(id), name: c.name }; }, 'f:' + c.name + ':' + c.size));
  if (!curTab) return; closeSheets(); await new Promise(r => setTimeout(r, 60)); act();
};
const TOOLS = () => [
  ['Converter de PDF', [
    ['file-text', 'PDF para Word', 'Texto editável', toolWord], ['table-2', 'PDF para Excel', 'Tabelas com formatação', toolExcel], ['image', 'PDF para imagens', 'JPG ou PNG', toolImages]]],
  ['Converter para PDF', [
    ['file-type-2', 'Word para PDF', 'Arquivos .docx', toolOffice('word')], ['file-spreadsheet', 'Excel para PDF', 'Arquivos .xlsx', toolOffice('excel')], ['presentation', 'PowerPoint para PDF', 'Arquivos .pptx', toolOffice('ppt')], ['images', 'Imagens para PDF', 'Fotos viram páginas', toolImgPdf]]],
  ['Organizar', [
    ['combine', 'Juntar PDFs', 'Vários em um', () => { closeSheets(); $('#hMerge').click(); }], ['scissors', 'Dividir PDF', 'Separar em arquivos', toolSplit], ['file-output', 'Extrair páginas', 'Salvar só algumas', inEditor('Extrair páginas', openExtract)],
    ['file-x-2', 'Remover páginas', 'Escolher e excluir', inEditor('Remover páginas', () => openOrganizer())], ['layout-grid', 'Organizar páginas', 'Mover, inserir e duplicar', inEditor('Organizar páginas', () => openOrganizer())], ['rotate-cw', 'Girar páginas', 'Todas ou algumas', inEditor('Girar páginas', () => openOrganizer())]]],
  ['Otimizar', [
    ['file-down', 'Comprimir PDF', 'Reduzir o tamanho', toolCompress], ['wrench', 'Reparar PDF', 'Recuperar com defeito', toolRepair]]],
  ['Editar', [
    ['text-cursor-input', 'Editar PDF', 'Texto, imagem e formas', inEditor('Editar PDF', () => setTab('edit'))], ['form-input', 'Preencher formulário', 'Campos do PDF', inEditor('Preencher formulário', () => { setTab('edit'); setTool('form'); })], ['list-ordered', 'Numerar páginas', 'Número e cabeçalho', inEditor('Numerar páginas', openHeaderFooter)],
    ['droplets', 'Marca d’água', 'Texto sobre as páginas', inEditor('Marca d’água', openWatermark)], ['crop', 'Recortar PDF', 'Tirar margens', toolCrop]]],
  ['Segurança', [
    ['signature', 'Assinar PDF', 'Assinatura e rubrica', inEditor('Assinar PDF', () => { setTab('sign'); openSignSheet('sign'); })], ['lock', 'Proteger PDF', 'Senha e permissões', toolProtect], ['lock-open', 'Desbloquear PDF', 'Remover a senha', toolUnlock],
    ['eraser', 'Apagar conteúdo', 'Remover dados sigilosos', inEditor('Apagar conteúdo', () => { if (!CFG.redact) { CFG.redact = true; saveCfg(); } setTab('edit'); setTool('white'); toast('Cubra o que deve sumir. Ao salvar, essas páginas viram imagem e o conteúdo é removido do arquivo.', 6500); })]]]
];
function openTools() {
  openSheet('Ferramentas', b => {
    b.classList.add('cfg', 'tools');
    for (const [t, l] of TOOLS()) b.append(h('h3', {}, t), h('div', { class: 'tgrid' }, ...l.map(([i, n, d, fn]) => h('button', { class: 'card', onclick: run(fn) }, ic(i), h('b', {}, n), h('small', {}, d)))));
    b.append(h('p', { class: 'hint' }, 'Tudo é feito no aparelho. Nenhum arquivo é enviado para a internet.'));
  }, { full: true });
}
