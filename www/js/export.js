'use strict';
/* ===== Geração do PDF final (pdf-lib) ===== */
const { PDFDocument, StandardFonts, rgb, degrees, BlendMode, LineCapStyle } = PDFLib;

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
const outName = suffix => safeName(S.name.replace(/\.pdf$/i, '')) + (suffix || '_editado') + '.pdf';

function applyForm(doc, srcId) {
  const vals = S.form[srcId]; if (!vals || !S.formTouched[srcId]) return;
  let form; try { form = doc.getForm(); } catch (e) { return; }
  for (const [name, val] of Object.entries(vals)) {
    try {
      const f = form.getField(name);
      if (f instanceof PDFLib.PDFTextField) f.setText(String(val || ''));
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

/** Monta um PDF novo a partir de uma lista de páginas (com todas as edições aplicadas). */
async function buildPdf(pages = S.pages, { subset = false } = {}) {
  const out = await PDFDocument.create();
  const loaded = new Map(), fonts = new Map(), imgs = new Map(), charsets = new Map();
  const srcDoc = async id => {
    if (loaded.has(id)) return loaded.get(id);
    const d = await PDFDocument.load(S.sources.get(id).bytes, { ignoreEncryption: true, updateMetadata: false });
    applyForm(d, id); loaded.set(id, d); return d;
  };
  const font = async (name, b, i) => {
    const key = name + (b ? 'b' : '') + (i ? 'i' : ''); if (fonts.has(key)) return fonts.get(key);
    const f = await out.embedFont(StandardFonts[FONT_MAP[name][(b ? 1 : 0) + (i ? 2 : 0) + (b && i ? 0 : 0)]]);
    fonts.set(key, f); charsets.set(f, new Set(f.getCharacterSet())); return f;
  };
  const safe = (f, str) => { const cs = charsets.get(f); return [...str].map(c => (cs.has(c.codePointAt(0)) ? c : '?')).join(''); };

  for (let pi = 0; pi < pages.length; pi++) {
    const pg = pages[pi]; let page, P;
    if (pg.blank) { page = out.addPage([pg.bw, pg.bh]); P = (x, y) => [x, pg.bh - y]; }
    else {
      const d = await srcDoc(pg.src); const [cp] = await out.copyPages(d, [pg.idx]); page = out.addPage(cp); cleanAnnots(page);
      const pj = await S.sources.get(pg.src).doc.getPage(pg.idx + 1); const vp = pj.getViewport({ scale: 1, rotation: pg.r0 });
      P = (x, y) => vp.convertToPdfPoint(x, y);
    }
    const ang = pg.r0, rot = degrees(ang);
    const rectOf = (x, y, w, h2) => { const a = P(x, y), b = P(x + w, y + h2); return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]) }; };
    const line = (a, b, th, col, extra = {}) => { const A = P(a[0], a[1]), B = P(b[0], b[1]); page.drawLine({ start: { x: A[0], y: A[1] }, end: { x: B[0], y: B[1] }, thickness: th, color: col, lineCap: LineCapStyle.Round, ...extra }); };
    const text = async (str, x, baseY, size, color, fname = 'Helvetica', b = false, i = false, opacity = 1, angle = ang) => {
      const f = await font(fname, b, i); const s = safe(f, str); const A = P(x, baseY);
      page.drawText(s, { x: A[0], y: A[1], size, font: f, color, rotate: degrees(angle), opacity });
    };

    /* marca d'água */
    if (S.wm && S.wm.text) {
      const f = await font('Helvetica', true, false), s = safe(f, S.wm.text), tw = f.widthOfTextAtSize(s, S.wm.size);
      const C = P(pg.bw / 2, pg.bh / 2), th = (ang + 45) * Math.PI / 180, off = S.wm.size * .33;
      page.drawText(s, { x: C[0] + (-tw / 2) * Math.cos(th) + off * Math.sin(th), y: C[1] + (-tw / 2) * Math.sin(th) - off * Math.cos(th), size: S.wm.size, font: f, color: parseColor(S.wm.color).color, rotate: degrees(ang + 45), opacity: S.wm.opacity });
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
        if (it.t === 'rect') page.drawRectangle({ ...rectOf(it.x + half, it.y + half, it.w - 2 * half, it.h - 2 * half), ...opts });
        else {
          const C = P(it.x + it.w / 2, it.y + it.h / 2), sw = ang % 180 === 90;
          const rx = Math.max(1, (it.w - 2 * half) / 2), ry = Math.max(1, (it.h - 2 * half) / 2);
          page.drawEllipse({ x: C[0], y: C[1], xScale: sw ? ry : rx, yScale: sw ? rx : ry, ...opts });
        }
      } else if (it.t === 'hl') {
        const { color } = parseColor(it.c);
        for (const r of it.rects) {
          if (it.k === 'hl') page.drawRectangle({ ...rectOf(r.x, r.y, r.w, r.h), color, opacity: 1, blendMode: BlendMode.Multiply });
          else if (it.k === 'ul') line([r.x, r.y + r.h - 1], [r.x + r.w, r.y + r.h - 1], 1.4, color, { lineCap: LineCapStyle.Butt });
          else line([r.x, r.y + r.h * .54], [r.x + r.w, r.y + r.h * .54], 1.4, color, { lineCap: LineCapStyle.Butt });
        }
      } else if (it.t === 'ink' || it.t === 'line' || it.t === 'arrow') {
        const col = parseColor(it.c).color;
        for (const st of strokesOf(it)) {
          if (st.length === 1) line(st[0], [st[0][0] + .01, st[0][1]], it.lw, col);
          for (let k = 1; k < st.length; k++) line(st[k - 1], st[k], it.lw, col);
        }
      } else if (it.t === 'text') {
        if (it.bg) { const bg = parseColor(it.bg); page.drawRectangle({ ...rectOf(it.x, it.y, it.w, it.h), color: bg.color, opacity: bg.alpha }); }
        const f = await font(it.f || 'Helvetica', it.b, it.i), col = parseColor(it.c).color, base = baselineOffset(it);
        for (let li = 0; li < it.lines.length; li++) {
          const s = safe(f, it.lines[li]); if (!s.trim()) continue; const tw = f.widthOfTextAtSize(s, it.s);
          const x = it.al === 'center' ? it.x + (it.w - tw) / 2 : it.al === 'right' ? it.x + it.w - PAD - tw : it.x + PAD;
          await text(s, x, it.y + base + li * it.s * LH, it.s, col, it.f || 'Helvetica', it.b, it.i);
        }
      } else if (it.t === 'img') {
        const src = S.assets[it.a]; if (!src) continue;
        let img = imgs.get(it.a);
        if (!img) { const bytes = dataBytes(src); img = /^data:image\/png/.test(src) ? await out.embedPng(bytes) : await out.embedJpg(bytes); imgs.set(it.a, img); }
        const A = P(it.x, it.y + it.h);
        page.drawImage(img, { x: A[0], y: A[1], width: it.w, height: it.h, rotate: rot, opacity: it.o == null ? 1 : it.o });
      }
    }
    page.setRotation(degrees((pg.r0 + pg.u) % 360));
  }
  const m = S.meta || {};
  out.setTitle(m.title || S.name.replace(/\.pdf$/i, '')); if (m.author) out.setAuthor(m.author); if (m.subject) out.setSubject(m.subject);
  if (m.keywords) out.setKeywords(m.keywords.split(/[,;]/).map(x => x.trim()).filter(Boolean));
  out.setProducer('NextPDF'); out.setCreator('NextPDF'); out.setModificationDate(new Date());
  return out.save({ useObjectStreams: true });
}

async function exportAndSave() {
  if (!S.pages.length) return;
  const bytes = await busy('Gerando PDF…', () => buildPdf());
  const ok = await saveFile(outName(), bytes, 'application/pdf');
  if (ok) S.dirty = false;
}
async function saveSubset(pages, suffix, msg) {
  const bytes = await busy('Gerando PDF…', () => buildPdf(pages, { subset: true }));
  await saveFile(outName(suffix), bytes, 'application/pdf');
}
async function exportPageImage(pg, fmt = 'png') {
  await busy('Gerando imagem…', async () => {
    const bytes = await buildPdf([pg], { subset: false });
    const doc = await pdfjsLib.getDocument({ data: bytes }).promise; const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: 2.5 }); const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: c, viewport: vp }).promise;
    const blob = await new Promise(r => cv.toBlob(r, fmt === 'jpg' ? 'image/jpeg' : 'image/png', .92));
    await saveFile(safeName(S.name.replace(/\.pdf$/i, '')) + '_pagina' + (S.pages.indexOf(pg) + 1) + '.' + fmt, blob);
  });
}
