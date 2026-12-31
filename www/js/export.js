'use strict';
/* ===== Geração do PDF final (pdf-lib) ===== */
const { PDFDocument, StandardFonts, rgb, degrees, BlendMode, LineCapStyle } = PDFLib;
const OP = PDFLib;   // operadores de baixo nível

function parseColor(hex) {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex || '#000000') || [0, '000000'];
  const n = parseInt(m[1], 16);
  return { color: rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255), alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
}
const dataBytes = url => { const b = atob(url.split(',')[1]); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
const FONT_MAP = {
  Helvetica: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  Times: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  Courier: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique']
};
const safeName = n => n.replace(/[^\p{L}\p{N} ._-]/gu, '_');
const outName = suffix => safeName(S.name.replace(/\.pdf$/i, '')) + (suffix || CFG.suffix) + '.pdf';

function applyForm(doc, srcId) {
  const vals = S.form[srcId]; if (!vals || !S.formTouched[srcId]) return;
  let form; try { form = doc.getForm(); } catch (e) { return; }
  for (const [name, val] of Object.entries(vals)) {
    try {
      const f = form.getField(name);
      if (f instanceof PDFLib.PDFTextField) f.setText([...String(val || '')].map(c => c === '\n' || inWinAnsi(c) ? c : '?').join(''));
      else if (f instanceof PDFLib.PDFCheckBox) { val ? f.check() : f.uncheck(); }
      else if (f instanceof PDFLib.PDFRadioGroup) { if (val) f.select(val); }
      else if (f instanceof PDFLib.PDFDropdown || f instanceof PDFLib.PDFOptionList) { if (val) f.select(val); }
    } catch (e) { /* campo não encontrado ou valor inválido */ }
  }
  try { form.updateFieldAppearances(); form.flatten(); } catch (e) { console.warn('flatten', e); }
}

/** Remove referências quebradas em /Annots (restam depois de achatar formulários). */
function cleanAnnots(page) {
  try {
    const ctx = page.doc.context, A = page.node.lookupMaybe(PDFLib.PDFName.of('Annots'), PDFLib.PDFArray); if (!A) return;
    for (let i = A.size() - 1; i >= 0; i--) { const e = A.get(i); if (e instanceof PDFLib.PDFRef && !ctx.lookup(e)) A.remove(i); }
  } catch (e) { console.warn('cleanAnnots', e); }
}

/** Página convertida em imagem: usada em PDFs criptografados e para remover de verdade o conteúdo coberto. */
async function rasterPage(out, pg) {
  const src = S.sources.get(pg.src), page = await src.doc.getPage(pg.idx + 1), vals = S.form[pg.src] || {};
  if (S.formTouched[pg.src]) for (const a of await page.getAnnotations({ intent: 'print' })) {
    if (a.subtype !== 'Widget' || !(a.fieldName in vals)) continue; const v = vals[a.fieldName];
    src.doc.annotationStorage.setValue(a.id, { value: a.radioButton ? v === a.buttonValue : v });
  }
  const k = Math.min(200 / 72, 5000 / Math.max(pg.bw, pg.bh)), cv = document.createElement('canvas');
  cv.width = Math.round(pg.bw * k); cv.height = Math.round(pg.bh * k);
  const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: c, viewport: page.getViewport({ scale: cv.width / pg.bw, rotation: pg.r0 }), intent: 'print', annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE }).promise;
  c.setTransform(cv.width / pg.bw, 0, 0, cv.height / pg.bh, 0, 0);
  for (const it of pg.items) {
    const b = it.cov ? { ...it.cov, fill: it.cov.c } : it.cover ? it : null; if (!b) continue;
    c.save(); c.translate(b.x + b.w / 2, b.y + b.h / 2); c.rotate((b.rot || 0) * Math.PI / 180); c.fillStyle = b.fill; c.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); c.restore();
  }
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .92)); cv.width = cv.height = 1;
  return out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
}

/** Copia de uma vez todas as páginas de cada PDF de origem: fontes e imagens em comum entram uma única vez no arquivo. */
async function copyAll(out, pages, srcDoc, skip) {
  const by = new Map(), res = new Map();
  pages.forEach((pg, i) => { if (pg.blank || skip(pg)) return; const g = by.get(pg.src) || by.set(pg.src, { idx: [], pos: [], rep: [] }).get(pg.src); if (g.idx.includes(pg.idx)) g.rep.push([i, pg.idx]); else { g.idx.push(pg.idx); g.pos.push(i); } });
  for (const [id, g] of by) {
    const d = await srcDoc(id); (await out.copyPages(d, g.idx)).forEach((p, k) => res.set(g.pos[k], p));
    for (const [i, idx] of g.rep) res.set(i, (await out.copyPages(d, [idx]))[0]);   // página repetida precisa de cópia própria
  }
  return res;
}
/** Religa os campos de formulário não preenchidos, para continuarem editáveis no arquivo salvo. */
function relinkForm(out, srcDocs) {
  try {
    const N = PDFLib.PDFName.of, ctx = out.context, roots = new Set();
    for (const page of out.getPages()) {
      const A = page.node.lookupMaybe(N('Annots'), PDFLib.PDFArray); if (!A) continue;
      for (let i = 0; i < A.size(); i++) {
        let ref = A.get(i), d = ctx.lookup(ref); if (!(d instanceof PDFLib.PDFDict) || d.get(N('Subtype')) !== N('Widget') || !(ref instanceof PDFLib.PDFRef)) continue;
        for (let n = 0; n < 20 && d.get(N('Parent')) instanceof PDFLib.PDFRef; n++) { ref = d.get(N('Parent')); d = ctx.lookup(ref); }
        roots.add(ref);
      }
    }
    if (!roots.size) return;
    const af = ctx.obj({ Fields: [...roots] });
    for (const s of srcDocs) { const a = s.catalog.lookupMaybe(N('AcroForm'), PDFLib.PDFDict); if (!a) continue; const cp = PDFLib.PDFObjectCopier.for(s.context, ctx); for (const k of ['DR', 'DA']) if (a.get(N(k)) && !af.get(N(k))) af.set(N(k), cp.copy(a.lookup(N(k)))); }
    out.catalog.set(N('AcroForm'), ctx.register(af));
  } catch (e) { console.warn('formulário', e); }
}

/** Monta um PDF novo a partir de uma lista de páginas (com todas as edições aplicadas). */
async function buildPdf(pages = S.pages, { subset = false } = {}) {
  await fontsReady;
  const out = await PDFDocument.create();
  const loaded = new Map(), fonts = new Map(), imgs = new Map(), charsets = new Map();
  /* PDF criptografado: trabalha com a cópia sem criptografia, mantendo o texto. Se não der, a página vai como imagem. */
  for (const id of new Set(pages.filter(p => p.src).map(p => p.src))) { const s = S.sources.get(id); if (s.enc && !s.locked && !s.dec) try { s.dec = await decryptPdf(s.bytes, s.doc._pw || ''); } catch (e) { console.warn(e); } }
  const raster = pg => { const s = S.sources.get(pg.src); return s.enc && !s.dec; };
  const srcDoc = async id => {
    if (loaded.has(id)) return loaded.get(id);
    const d = await PDFDocument.load(S.sources.get(id).dec || S.sources.get(id).bytes, { ignoreEncryption: true, updateMetadata: false });
    applyForm(d, id); loaded.set(id, d); return d;
  };
  const font = async (name, b, i) => {
    const key = name + (b ? 'b' : '') + (i ? 'i' : ''); if (fonts.has(key)) return fonts.get(key);
    const f = await out.embedFont(StandardFonts[FONT_MAP[name][(b ? 1 : 0) + (i ? 2 : 0)]]);
    fonts.set(key, f); charsets.set(f, new Set(f.getCharacterSet())); return f;
  };
  const safe = (f, str) => { const cs = charsets.get(f); return [...str].map(c => (cs.has(c.codePointAt(0)) ? c : '?')).join(''); };

  const redacts = pg => CFG.redact && pg.items.some(i => i.cov || i.cover);
  const copied = await copyAll(out, pages, srcDoc, pg => redacts(pg) || raster(pg) || S.sources.get(pg.src).locked);
  for (let pi = 0; pi < pages.length; pi++) {
    const pg = pages[pi]; let page, P, ang = pg.r0;
    if (!pg.blank && S.sources.get(pg.src).locked) throw new Error('O autor de “' + S.sources.get(pg.src).name + '” bloqueou alterações neste PDF.');
    if (!pg.blank && (redacts(pg) || raster(pg))) {
      const im = await rasterPage(out, pg); ang = 0; page = out.addPage([pg.bw, pg.bh]);
      page.drawImage(im, { x: 0, y: 0, width: pg.bw, height: pg.bh }); P = (x, y) => [x, pg.bh - y];
    } else if (pg.blank) { page = out.addPage([pg.bw, pg.bh]); P = (x, y) => [x, pg.bh - y]; }
    else {
      page = out.addPage(copied.get(pi)); cleanAnnots(page);
      const pj = await S.sources.get(pg.src).doc.getPage(pg.idx + 1); const vp = pj.getViewport({ scale: 1, rotation: pg.r0 });
      P = (x, y) => vp.convertToPdfPoint(x, y);
    }
    /* caixa com giro: canto inferior esquerdo do item + ângulo (o PDF gira no sentido anti-horário) */
    const boxOf = (b, inset = 0) => { const q = { ...b, x: b.x + inset, y: b.y + inset, w: Math.max(.1, b.w - 2 * inset), h: Math.max(.1, b.h - 2 * inset) }, A = P(...localPt(q, -.5, .5)); return { x: A[0], y: A[1], width: q.w, height: q.h, rotate: degrees(ang - (b.rot || 0)) }; };
    const rectOf = (x, y, w, h2) => { const a = P(x, y), b = P(x + w, y + h2); return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]) }; };
    const line = (a, b, th, col, extra = {}) => { const A = P(a[0], a[1]), B = P(b[0], b[1]); page.drawLine({ start: { x: A[0], y: A[1] }, end: { x: B[0], y: B[1] }, thickness: th, color: col, lineCap: LineCapStyle.Round, ...extra }); };
    const text = async (str, x, baseY, size, color, fname = 'Helvetica', b = false, i = false, opacity = 1, angle = ang) => {
      const f = await font(fname, b, i); const s = safe(f, str); const A = P(x, baseY);
      page.drawText(s, { x: A[0], y: A[1], size, font: f, color, rotate: degrees(angle), opacity });
    };
    /* fundos do texto editado: por baixo de tudo que foi acrescentado */
    for (const it of pg.items) if (it.cov) page.drawRectangle({ ...boxOf(it.cov), color: parseColor(it.cov.c).color });

    /* marca d'água */
    if (S.wm && S.wm.text) {
      const f = await font('Helvetica', true, false), s = safe(f, S.wm.text), tw = f.widthOfTextAtSize(s, S.wm.size);
      const C = P(pg.bw / 2, pg.bh / 2), wa = ang + pg.u + 45, th = wa * Math.PI / 180, off = S.wm.size * .33;
      page.drawText(s, { x: C[0] + (-tw / 2) * Math.cos(th) + off * Math.sin(th), y: C[1] + (-tw / 2) * Math.sin(th) - off * Math.cos(th), size: S.wm.size, font: f, color: parseColor(S.wm.color).color, rotate: degrees(wa), opacity: S.wm.opacity });
    }
    /* cabeçalho, rodapé, numeração */
    for (const b of decorBoxes(pg, subset ? { i: pi, N: pages.length } : { i: S.pages.indexOf(pg), N: S.pages.length })) {
      const f = await font('Helvetica', false, false), s = safe(f, b.text), tw = f.widthOfTextAtSize(s, b.size);
      const x = b.align === 'left' ? b.x : b.align === 'right' ? b.x + b.w - tw : b.x + (b.w - tw) / 2;
      await text(s, x, b.y + 1.0465 * b.size, b.size, rgb(.33, .33, .33));
    }

    for (const it of pg.items) {
      if (it.t === 'rect' || it.t === 'ellipse') {
        const half = (it.lw && it.c) ? it.lw / 2 : 0, fill = it.fill ? parseColor(it.fill) : null, brd = (it.lw && it.c) ? parseColor(it.c) : null;
        const opts = {};
        if (fill) { opts.color = fill.color; opts.opacity = fill.alpha; }
        if (brd) { opts.borderColor = brd.color; opts.borderWidth = it.lw; opts.borderOpacity = 1; }
        if (!fill && !brd) continue;
        if (it.t === 'rect') page.drawRectangle({ ...boxOf(it, half), ...opts });
        else {
          const C = P(it.x + it.w / 2, it.y + it.h / 2);
          const rx = Math.max(1, (it.w - 2 * half) / 2), ry = Math.max(1, (it.h - 2 * half) / 2);
          page.drawEllipse({ x: C[0], y: C[1], xScale: rx, yScale: ry, rotate: degrees(ang - (it.rot || 0)), ...opts });
        }
      } else if (it.t === 'hl') {
        const { color } = parseColor(it.c);
        for (const r of it.rects) {
          if (it.k === 'hl') page.drawRectangle({ ...rectOf(r.x, r.y, r.w, r.h), color, opacity: 1, blendMode: BlendMode.Multiply });
          else if (it.k === 'ul') line([r.x, r.y + r.h - 1.2], [r.x + r.w, r.y + r.h - 1.2], 1.6, color, { lineCap: LineCapStyle.Butt });
          else line([r.x, r.y + r.h * .54], [r.x + r.w, r.y + r.h * .54], 1.6, color, { lineCap: LineCapStyle.Butt });
        }
      } else if (it.t === 'ink' || it.t === 'line' || it.t === 'arrow') {
        const col = parseColor(it.c).color;
        /* um caminho único por traço, com a mesma curva desenhada na tela */
        for (const st of strokesOf(it)) {
          const p = st.map(([x, y]) => P(x, y)), n = p.length, ops = [OP.moveTo(...p[0])];
          if (n === 1) ops.push(OP.lineTo(p[0][0] + .01, p[0][1]));
          else if (it.t !== 'ink' || it.sharp || n < 3) for (let k = 1; k < n; k++) ops.push(OP.lineTo(...p[k]));
          else { for (let k = 1; k < n - 1; k++) ops.push(OP.appendQuadraticCurve(p[k][0], p[k][1], (p[k][0] + p[k + 1][0]) / 2, (p[k][1] + p[k + 1][1]) / 2)); ops.push(OP.lineTo(...p[n - 1])); }
          page.pushOperators(OP.pushGraphicsState(), OP.setStrokingColor(col), OP.setLineWidth(it.lw), OP.setLineCap(LineCapStyle.Round), OP.setLineJoin(OP.LineJoinStyle.Round), ...ops, OP.stroke(), OP.popGraphicsState());
        }
      } else if (it.t === 'text') {
        if (it.bg) { const bg = parseColor(it.bg); page.drawRectangle({ ...boxOf(it), color: bg.color, opacity: bg.alpha }); }
        const f = await font(it.f || 'Helvetica', it.b, it.i), col = parseColor(it.c).color, base = baselineOffset(it);
        for (let li = 0; li < it.lines.length; li++) {
          const s = safe(f, it.lines[li]); if (!s.trim()) continue; const tw = measure(s, it);
          const x = it.al === 'center' ? it.x + (it.w - tw) / 2 : it.al === 'right' ? it.x + it.w - PAD - tw : it.x + PAD;
          const A = P(...localPt(it, (x - it.x) / it.w - .5, (base + li * it.s * LH) / it.h - .5)), sq = it.hs && it.hs !== 1;
          if (sq) page.pushOperators(OP.pushGraphicsState(), OP.setCharacterSqueeze(it.hs * 100));
          page.drawText(s, { x: A[0], y: A[1], size: it.s, font: f, color: col, rotate: degrees(ang - (it.rot || 0)) });
          if (sq) page.pushOperators(OP.popGraphicsState());
        }
      } else if (it.t === 'img') {
        const src = S.assets[it.a]; if (!src) continue;
        let img = imgs.get(it.a);
        if (!img) { const bytes = dataBytes(src); img = /^data:image\/png/.test(src) ? await out.embedPng(bytes) : await out.embedJpg(bytes); imgs.set(it.a, img); }
        page.drawImage(img, { ...boxOf(it), opacity: it.o == null ? 1 : it.o });
      }
    }
    page.setRotation(degrees((ang + pg.u) % 360));
  }
  const m = S.meta || {};
  out.setTitle(m.title || S.name.replace(/\.pdf$/i, '')); if (m.author || CFG.author) out.setAuthor(m.author || CFG.author); if (m.subject) out.setSubject(m.subject);
  if (m.keywords) out.setKeywords(m.keywords.split(/[,;]/).map(x => x.trim()).filter(Boolean));
  out.setProducer('NextPDF'); out.setCreator('NextPDF'); out.setModificationDate(new Date());
  relinkForm(out, loaded.values());
  return out.save({ useObjectStreams: true, updateFieldAppearances: false });
}

async function exportAndSave() {
  if (!S.pages.length) return;
  const rev = S.rev, tab = curTab;
  try {
    const bytes = await busy('Gerando PDF…', () => buildPdf());
    const ok = await saveFile(outName(), bytes, 'application/pdf');
    if (ok && tab === curTab && rev === S.rev) { S.dirty = false; renderTabs(); schedulePersist(); }
  } catch (e) { console.error(e); toast(e.message || 'Não foi possível gerar o PDF.', 5000); }
}
async function saveSubset(pages, suffix, msg) {
  try { const bytes = await busy('Gerando PDF…', () => buildPdf(pages, { subset: true })); await saveFile(outName(suffix), bytes, 'application/pdf'); }
  catch (e) { console.error(e); toast(e.message || 'Não foi possível gerar o PDF.', 5000); }
}
async function exportPageImage(pg, fmt = 'png') {
  try { const blob = await busy('Gerando imagem…', async () => {
    const bytes = await buildPdf([pg], { subset: false });
    const doc = await pdfjsLib.getDocument({ data: bytes }).promise; const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: 2.5 }); const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: c, viewport: vp }).promise;
    await doc.destroy();
    return new Promise(r => cv.toBlob(r, fmt === 'jpg' ? 'image/jpeg' : 'image/png', .92));
  });
  await saveFile(safeName(S.name.replace(/\.pdf$/i, '')) + '_pagina' + (S.pages.indexOf(pg) + 1) + '.' + fmt, blob);
  } catch (e) { console.error(e); toast(e.message || 'Não foi possível gerar a imagem.', 5000); }
}
