'use strict';
/* ===== Office para PDF: base comum =====
   Cada formato vira uma lista de páginas {w, h, ops} em pontos; writeOps grava o PDF.
   ops: {k:'r'} retângulo, {k:'p'} caminho SVG, {k:'t'} texto, {k:'i'} imagem, {k:'g'} grupo com giro ou recorte. */

const loadScript = src => new Promise((res, rej) => { const s = h('script', { src }); s.onload = res; s.onerror = () => rej(new Error('Não foi possível carregar esta ferramenta.')); document.head.append(s); });
const lazyLib = (src, ok) => { let p = null; return () => p || (p = (ok() ? Promise.resolve() : loadScript(src)).catch(e => { p = null; throw e; })); };
const needFontkit = lazyLib('vendor/fontkit.js', () => !!window.fontkit), needSSF = lazyLib('vendor/ssf.js', () => !!window.SSF), needZip = lazyLib('vendor/jszip.min.js', () => !!window.JSZip), needDocx = lazyLib('vendor/docx-preview.min.js', () => !!window.docx);

/* ----- fontes: famílias livres com as mesmas medidas das mais usadas no Office ----- */
const OFF = { sans: 'O Sans', serif: 'O Serif', mono: 'O Mono', carlito: 'O Carlito', caladea: 'O Caladea' }, STY = ['regular', 'bold', 'italic', 'bolditalic'];
let _offFonts = null;
function officeFonts() {
  return _offFonts || (_offFonts = Promise.all([...Object.entries(OFF).flatMap(([k, n]) => STY.map((s, i) => [n, k + '-' + s, i & 1 ? '700' : '400', i > 1 ? 'italic' : 'normal'])), ['O Symbols', 'symbols', '400', 'normal']].map(async ([n, f, w, st]) => { const ff = new FontFace(n, `url(vendor/fonts/office/${f}.ttf)`, { weight: w, style: st }); await ff.load(); document.fonts.add(ff); })).catch(e => { _offFonts = null; throw e; }));
}
function mapFont(name) {
  const n = String(name || '').toLowerCase().replace(/["'\s]/g, '');
  if (/courier|consol|mono|lucidacons|menlo/.test(n)) return 'mono';
  if (/cambria|caladea/.test(n)) return 'caladea';
  if (/times|georgia|garamond|serif(?!.*sans)|bookman|palatino|century(?!gothic)|minion|baskerville|constantia|roman/.test(n) && !/sans/.test(n)) return 'serif';
  if (/calibri|carlito|aptos|segoe|corbel|candara|lato|opensans|roboto|sourcesans|trebuchet|gillsans|bahnschrift/.test(n)) return 'carlito';
  return 'sans';
}
const cssFont = (f, b, i, s) => `${i ? 'italic ' : ''}${b ? 'bold ' : ''}${s}px "${OFF[f]}","O Symbols"`;
const _mc = document.createElement('canvas').getContext('2d'); try { _mc.fontKerning = 'none'; } catch (e) { }
const _asc = new Map();
function fontAscent(f) { if (!_asc.has(f)) { _mc.font = cssFont(f, false, false, 100); const m = _mc.measureText('x'); _asc.set(f, { a: m.fontBoundingBoxAscent / 100, d: m.fontBoundingBoxDescent / 100 }); } return _asc.get(f); }
const textW = (s, f, b, i, sz) => { _mc.font = cssFont(f, b, i, 100); return _mc.measureText(s).width * sz / 100; };
/* marcadores das fontes Symbol e Wingdings */
const PUA = { 0xf0b7: '•', 0xf0a7: '▪', 0xf0fc: '✓', 0xf0d8: '➢', 0xf076: '❖', 0xf0a8: '◻', 0xf06f: '□', 0xf06e: '■', 0xf0e0: '→', 0xf0fb: '✗', 0xf0fe: '☑', 0xf071: '❑', 0xf06c: '●', 0xf075: '◆', 0xf02d: '−', 0xf0b0: '°', 0xf0b1: '±', 0xf0ae: '→', 0xf046: '☞' };
const fixPua = s => s.replace(/[\uf000-\uf0ff]/g, c => PUA[c.charCodeAt(0)] || '•');

/* ----- gravação ----- */
async function writeOps(pages, meta = {}) {
  await needFontkit(); const doc = await PDFDocument.create(); doc.registerFontkit(window.fontkit); const F = new Map(), I = new Map(), P = PDFLib;
  const cover = new Map(), font = async k => { if (!F.has(k)) { const b = new Uint8Array(await (await fetch(`vendor/fonts/office/${k}.ttf`)).arrayBuffer()); const e = await doc.embedFont(b, { subset: true }); F.set(k, e); cover.set(k, new Set(e.getCharacterSet())); } return F.get(k); };
  const colr = c => { const m = /^#([0-9a-f]{6})/i.exec(c || ''); const v = m ? parseInt(m[1], 16) : 0; return rgb((v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255); };
  const image = async o => { const key = o.src; if (!I.has(key)) I.set(key, (async () => { try { let b = o.bytes || new Uint8Array(await (await fetch(o.src)).arrayBuffer()); if (b[0] === 0x89 && b[1] === 0x50) return await doc.embedPng(b); if (b[0] === 0xff && b[1] === 0xd8) return await doc.embedJpg(b); } catch (e) { } try { return await doc.embedPng(await toPng(o)); } catch (e) { console.warn('imagem', e); return null; } })()); return I.get(key); };
  /* caractere que nenhuma fonte tem (emoji, chinês…): vai como imagem pequena */
  const glyphPic = async (ch, s, c) => { const k = 6, q = document.createElement('canvas'); let x = q.getContext('2d'); x.font = `${s * k}px sans-serif`; const w = Math.max(1, x.measureText(ch).width); q.width = Math.ceil(w); q.height = Math.ceil(s * k * 1.4); x = q.getContext('2d'); x.font = `${s * k}px sans-serif`; x.fillStyle = c; x.fillText(ch, 0, s * k * 1.05); const b = await new Promise(r => q.toBlob(r, 'image/png')); return { im: await doc.embedPng(new Uint8Array(await b.arrayBuffer())), w: q.width / k, h: q.height / k, up: s * 1.05 }; };
  for (const pg of pages) {
    const page = doc.addPage([pg.w, pg.h]), H = pg.h, fk = new Map(), gsK = new Map();
    const alpha = a => { const v = Math.round(a * 100) / 100; if (!gsK.has(v)) gsK.set(v, page.node.newExtGState('GA', doc.context.obj({ Type: 'ExtGState', ca: v, CA: v }))); return gsK.get(v); };
    const draw = async list => {
      for (const o of list) {
        const a = o.op === undefined ? 1 : o.op; if (a <= .01) continue; const wrap = a < .99; if (wrap) page.pushOperators(P.pushGraphicsState(), P.setGraphicsState(alpha(a)));
        if (o.k === 'r') { if (o.w > 0 && o.h > 0) page.pushOperators(P.setFillingColor(colr(o.c)), P.rectangle(o.x, H - o.y - o.h, o.w, o.h), P.fill()); }
        else if (o.k === 'p') { try { page.drawSvgPath(o.d, { x: o.x || 0, y: H - (o.y || 0), scale: o.sc || 1, color: o.fill ? colr(o.fill) : undefined, borderColor: o.st ? colr(o.st) : undefined, borderWidth: o.st ? o.lw / (o.sc || 1) : undefined, borderDashArray: o.dash, borderLineCap: o.round ? LineCapStyle.Round : undefined }); } catch (e) { console.warn('forma', e); } }
        else if (o.k === 'i') { const im = await image(o); if (im) page.drawImage(im, { x: o.x, y: H - o.y - o.h, width: o.w, height: o.h }); }
        else if (o.k === 't') {
          const key = o.f + '-' + STY[(o.b ? 1 : 0) + (o.i ? 2 : 0)]; await font(key); let x = o.x; const parts = []; const str = fixPua(o.str).replace(/[\t\u00a0]/g, ' ').replace(/[\u200b-\u200f\u00ad\ufeff\u2028\u2029\r\n]/g, '');
          for (const ch of str) { const cp = ch.codePointAt(0); let k = cover.get(key).has(cp) ? key : null; if (!k) { await font('symbols'); k = cover.get('symbols').has(cp) ? 'symbols' : 'pic'; } const l = parts[parts.length - 1]; if (l && l.k === k && k !== 'pic') l.s += ch; else parts.push({ k, s: ch }); }
          for (const q of parts) {
            if (q.k === 'pic') { if (!q.s.trim()) continue; const g = await glyphPic(q.s, o.s, o.c); page.drawImage(g.im, { x, y: H - o.y - (g.h - g.up), width: g.w, height: g.h }); x += g.w; continue; }
            const f = F.get(q.k); if (!fk.has(q.k)) fk.set(q.k, page.node.newFontDictionary(f.name, f.ref)); const ops = [P.beginText(), P.setFillingColor(colr(o.c)), P.setFontAndSize(fk.get(q.k), o.s)];
            ops.push(P.setCharacterSpacing(o.ls || 0), P.setTextMatrix(1, 0, 0, 1, x, H - o.y), P.showText(f.encodeText(q.s)), P.endText()); page.pushOperators(...ops); x += f.widthOfTextAtSize(q.s, o.s) + (o.ls || 0) * q.s.length;
          }
        }
        else if (o.k === 'g') {
          page.pushOperators(P.pushGraphicsState());
          if (o.clip) page.pushOperators(P.rectangle(o.clip.x, H - o.clip.y - o.clip.h, o.clip.w, o.clip.h), P.clip(), P.endPath());
          if (o.rot || o.fx || o.fy) { const t = -(o.rot || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), fx = o.fx ? -1 : 1, fy = o.fy ? -1 : 1, cx = o.cx, cy = H - o.cy; page.pushOperators(P.concatTransformationMatrix(c * fx, s * fx, -s * fy, c * fy, cx - (c * fx * cx - s * fy * cy), cy - (s * fx * cx + c * fy * cy))); }
          await draw(o.ops); page.pushOperators(P.popGraphicsState());
        }
        if (wrap) page.pushOperators(P.popGraphicsState());
      }
    };
    await draw(pg.ops); await new Promise(r => setTimeout(r));
  }
  if (meta.title) doc.setTitle(meta.title); if (CFG.author) doc.setAuthor(CFG.author); doc.setProducer('NextPDF'); doc.setCreator('NextPDF'); return doc.save();
}
async function toPng(o) {
  const bl = o.bytes ? URL.createObjectURL(new Blob([o.bytes], o.mime ? { type: o.mime } : {})) : o.src, im = new Image(); im.src = bl; await im.decode();
  const W = im.naturalWidth || 800, H = im.naturalHeight || 600, k = Math.min(1, 2600 / Math.max(W, H)), c = document.createElement('canvas'); c.width = Math.max(1, W * k); c.height = Math.max(1, H * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); if (o.bytes) URL.revokeObjectURL(bl);
  return new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/png'))).arrayBuffer());
}
/** Desenha ops simples num canvas (gráficos dentro de documentos do Word). */
function opsToCanvas(ops, w, hh, k = 3) {
  const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(hh * k); const c = cv.getContext('2d'); c.scale(k, k);
  const go = l => l.forEach(o => { c.globalAlpha = o.op === undefined ? 1 : o.op; if (o.k === 'r') { c.fillStyle = o.c; c.fillRect(o.x, o.y, o.w, o.h); } else if (o.k === 'p') { const p = new Path2D(o.d); c.save(); c.translate(o.x || 0, o.y || 0); if (o.fill) { c.fillStyle = o.fill; c.fill(p); } if (o.st) { c.strokeStyle = o.st; c.lineWidth = o.lw; c.setLineDash(o.dash || []); c.stroke(p); } c.restore(); } else if (o.k === 't') { c.fillStyle = o.c; c.font = cssFont(o.f, o.b, o.i, o.s); c.fillText(o.str, o.x, o.y); } else if (o.k === 'g') { c.save(); if (o.rot) { c.translate(o.cx, o.cy); c.rotate(o.rot * Math.PI / 180); c.translate(-o.cx, -o.cy); } go(o.ops); c.restore(); } });
  go(ops); return cv;
}

/* ----- XML do Office ----- */
const kids = (n, name) => { const l = []; if (n) for (let c = n.firstElementChild; c; c = c.nextElementSibling) if (!name || c.localName === name) l.push(c); return l; };
const kid = (n, ...path) => { for (const p of path) { if (!n) return null; let r = null; for (let c = n.firstElementChild; c; c = c.nextElementSibling) if (c.localName === p) { r = c; break; } n = r; } return n; };
const at = (n, k, d = null) => { if (!n) return d; const v = n.getAttribute(k); return v === null ? d : v; };
const num = (n, k, d = 0) => { const v = at(n, k); return v === null || v === '' || isNaN(+v) ? d : +v; };
const flag = (n, k, d = false) => { const v = at(n, k); return v === null ? d : v === '1' || v === 'true' || v === 'on'; };
const relId = (n, k = 'embed') => { if (!n) return null; for (const a of n.attributes) if (a.localName === k && /relationships/.test(a.namespaceURI || '')) return a.value; return null; };
const allOf = (n, name) => (n ? [...n.getElementsByTagNameNS('*', name)] : []);
class Pkg {
  constructor(bytes) { try { this.f = fflate.unzipSync(bytes); } catch (e) { throw new Error('Não foi possível ler este arquivo. Ele pode estar danificado ou protegido por senha.'); } this.c = new Map(); }
  xml(p) { if (!p) return null; if (this.c.has(p)) return this.c.get(p); const b = this.f[p]; let r = null; if (b) { r = new DOMParser().parseFromString(new TextDecoder().decode(b).replace(/^\ufeff/, ''), 'application/xml').documentElement; } this.c.set(p, r); return r; }
  rels(p) { const i = p.lastIndexOf('/'), dir = p.slice(0, i + 1), x = this.xml(dir + '_rels/' + p.slice(i + 1) + '.rels'), m = new Map(); kids(x).forEach(r => { let t = at(r, 'Target', ''); if (at(r, 'TargetMode') !== 'External') { if (t[0] === '/') t = t.slice(1); else { const s = dir.split('/').slice(0, -1); t.split('/').forEach(q => { if (q === '..') s.pop(); else if (q !== '.') s.push(q); }); t = s.join('/'); } } m.set(at(r, 'Id'), { type: at(r, 'Type', '').split('/').pop(), t }); }); return m; }
}
const MIMES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' };
const mimeOf = p => MIMES[p.split('.').pop().toLowerCase()];

/* ----- cores do tema ----- */
const lin = v => ((v /= 255) <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)), unlin = v => 255 * (v <= .0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - .055);
function hslMod(hex, f) { let [r, g, b] = [1, 3, 5].map(i => parseInt(hex.substr(i, 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let hh = 0, s = 0, l = (mx + mn) / 2; const d = mx - mn; if (d) { s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh /= 6; } [hh, s, l] = f(hh, s, l); s = clamp(s, 0, 1); l = clamp(l, 0, 1); const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, t = x => { x = (x + 1) % 1; return x < 1 / 6 ? p + (q - p) * 6 * x : x < .5 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p; }; return hex3((s ? [t(hh + 1 / 3), t(hh), t(hh - 1 / 3)] : [l, l, l]).map(v => v * 255)); }
function readTheme(x) {
  const c = {}, sc = x && allOf(x, 'clrScheme')[0]; kids(sc).forEach(n => { const v = n.firstElementChild; c[n.localName] = '#' + (at(v, 'lastClr') || at(v, 'val') || '000000').toLowerCase(); });
  const fs = x && allOf(x, 'fontScheme')[0]; return { c: { dk1: '#000000', lt1: '#ffffff', dk2: '#1f497d', lt2: '#eeece1', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', hlink: '#0563c1', folHlink: '#954f72', ...c }, major: at(kid(fs, 'majorFont', 'latin'), 'typeface') || 'Calibri', minor: at(kid(fs, 'minorFont', 'latin'), 'typeface') || 'Calibri', x };
}
const PRST = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', orange: '#ffa500' };
/** Elemento de cor (srgbClr, schemeClr…) -> {c, a} */
function drawColor(n, th, map, ph) {
  if (!n) return null; let c; const v = at(n, 'val');
  if (n.localName === 'srgbClr') c = '#' + v.toLowerCase(); else if (n.localName === 'sysClr') c = '#' + (at(n, 'lastClr') || (v === 'window' ? 'ffffff' : '000000')).toLowerCase(); else if (n.localName === 'prstClr') c = PRST[v] || '#808080';
  else if (n.localName === 'schemeClr') { if (v === 'phClr') c = ph || '#000000'; else { const k = (map && map[v]) || { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }[v] || v; c = th.c[k] || '#000000'; } } else if (n.localName === 'scrgbClr') c = hex3(['r', 'g', 'b'].map(k => num(n, k) / 100000 * 255)); else return null;
  let a = 1; for (const m of kids(n)) { const p = num(m, 'val') / 100000; if (m.localName === 'alpha') a = p; else if (m.localName === 'lumMod') c = hslMod(c, (H, s, l) => [H, s, l * p]); else if (m.localName === 'lumOff') c = hslMod(c, (H, s, l) => [H, s, l + p]); else if (m.localName === 'satMod') c = hslMod(c, (H, s, l) => [H, s * p, l]); else if (m.localName === 'shade') c = hex3([1, 3, 5].map(i => unlin(lin(parseInt(c.substr(i, 2), 16)) * p))); else if (m.localName === 'tint') c = hex3([1, 3, 5].map(i => unlin(lin(parseInt(c.substr(i, 2), 16)) * p + 1 - p))); }
  return { c, a };
}

/* ===== Gráficos (c:chartSpace) ===== */
function chartOps(cs, th, map, X, Y, W, H, base = 9) {
  const ops = [], fam = mapFont(th.minor), grey = '#595959', T = (s, x, y, o = {}) => { s = String(s); const sz = o.s || base, w = textW(s, fam, o.b, false, sz); ops.push({ k: 't', x: o.al === 'c' ? x - w / 2 : o.al === 'r' ? x - w : x, y, s: sz, str: s, f: fam, b: o.b, c: o.c || grey }); return w; };
  const chart = kid(cs, 'chart'), plot = kid(chart, 'plotArea'); if (!plot) return ops;
  const fillOf = (sp, d) => { const f = sp && kid(sp, 'solidFill'); if (f) { const c = drawColor(f.firstElementChild, th, map); return c ? c.c : d; } if (sp && kid(sp, 'noFill')) return null; const g = sp && kid(sp, 'gradFill', 'gsLst'); if (g) { const c = drawColor(g.firstElementChild.firstElementChild, th, map); return c ? c.c : d; } return d; };
  const lineOf = (sp, d) => { const l = sp && kid(sp, 'ln'); return { c: l ? fillOf(l, d) : d, w: l && at(l, 'w') ? num(l, 'w') / 12700 : null }; };
  const bg = fillOf(kid(cs, 'spPr'), '#ffffff'); if (bg) ops.push({ k: 'r', x: X, y: Y, w: W, h: H, c: bg }); const bl = lineOf(kid(cs, 'spPr'), null); if (bl.c) ops.push({ k: 'p', d: `M${X} ${Y}h${W}v${H}h${-W}z`, st: bl.c, lw: bl.w || .75 });
  const refV = n => { const f = kid(n, 'numRef', 'f') || kid(n, 'strRef', 'f'); if (!f || !cs._cells) return null; const c = cs._cells(f.textContent); if (!c) return null; c.fmt = c.fmt || ''; return c; };
  const pts = n => { if (!n) return null; const r = n && (kid(n, 'numRef', 'numCache') || kid(n, 'strRef', 'strCache') || kid(n, 'numLit') || kid(n, 'strLit') || kid(n, 'multiLvlStrRef', 'multiLvlStrCache', 'lvl')); if (!r) return refV(n); const cnt = num(kid(r, 'ptCount') || kid(n, 'multiLvlStrRef', 'multiLvlStrCache', 'ptCount'), 'val'), v = new Array(cnt).fill(null), fc = kid(r, 'formatCode'); kids(r, 'pt').forEach(p => { v[num(p, 'idx')] = kid(p, 'v').textContent; }); v.fmt = fc ? fc.textContent : ''; return v; };
  const fmtN = (v, f) => { if (v === null || v === undefined || isNaN(v)) return ''; if (f && !/general|geral/i.test(f)) try { return fmtValue(+v, f).t; } catch (e) { } return String(+(+v).toPrecision(6)).replace('.', ','); };
  const types = kids(plot).filter(n => /Chart$/.test(n.localName)), axes = kids(plot).filter(n => /Ax$/.test(n.localName)); let ci = 0; const series = [];
  for (const t of types) { const ax = kids(t, 'axId').map(a => at(a, 'val')); for (const s of kids(t, 'ser')) { const xy = /scatter|bubble/.test(t.localName), idx = num(kid(s, 'idx'), 'val', ci), def = th.c['accent' + (idx % 6 + 1)] || '#4472c4', sp = kid(s, 'spPr'), val = pts(kid(s, xy ? 'yVal' : 'val')) || [], tx = kid(s, 'tx'), nm = tx ? (pts(tx) || [])[0] || (kid(tx, 'v') || {}).textContent || '' : 'Série ' + (ci + 1);
    series.push({ t, type: t.localName.replace(/3?D?Chart$/, ''), dir: at(kid(t, 'barDir'), 'val', 'col'), grp: at(kid(t, 'grouping'), 'val', 'standard'), nm, v: val.map(q => (q === null ? null : +q)), fmt: val.fmt, cat: pts(kid(s, xy ? 'xVal' : 'cat')), c: fillOf(sp, def), ln: lineOf(sp, def), ax, lab: kid(s, 'dLbls') || kid(t, 'dLbls'), dpt: new Map(kids(s, 'dPt').map(d => [num(kid(d, 'idx'), 'val'), fillOf(kid(d, 'spPr'), def)])), mark: at(kid(s, 'marker', 'symbol'), 'val'), gap: num(kid(t, 'gapWidth'), 'val', 150), ov: num(kid(t, 'overlap'), 'val', 0) }); ci++; } }
  if (!series.length) return ops; let top = Y + 6, bot = Y + H - 6, L = X + 8, R = X + W - 8;
  const ti = kid(chart, 'title'); if (ti && !flag(kid(chart, 'autoTitleDeleted'), 'val')) { let s = allOf(ti, 't').map(n => n.textContent).join('') || (series.length === 1 ? series[0].nm : ''); const rp = allOf(ti, 'defRPr')[0] || allOf(ti, 'rPr')[0], sz = rp && at(rp, 'sz') ? num(rp, 'sz') / 100 : 14; if (s) { const b = flag(rp, 'b', false); let z = sz; while (z > 6 && textW(s, fam, b, false, z) > W - 16) z -= .5; T(s, X + W / 2, top + z, { s: z, b, al: 'c' }); top += z * 1.5 + 4; } }
  const pie = /pie|doughnut|ofPie/.test(series[0].type), leg = kid(chart, 'legend');
  if (leg) {
    const items = pie ? (series[0].cat || series[0].v.map((_, i) => i + 1)).map((n, i) => [n, series[0].dpt.get(i) || th.c['accent' + (i % 6 + 1)]]) : series.map(s => [s.nm, /line|scatter/.test(s.type) ? s.ln.c || s.c : s.c]), pos = at(kid(leg, 'legendPos'), 'val', 'r'), ws = items.map(i => textW(String(i[0]), fam, false, false, base) + 20);
    if (pos === 'b' || pos === 't') { const rows = [[]]; let cw = 0; items.forEach((it, i) => { if (cw + ws[i] > W - 16 && cw) { rows.push([]); cw = 0; } rows[rows.length - 1].push(i); cw += ws[i]; }); const hh = rows.length * base * 1.5; let y = pos === 'b' ? bot - hh + base : top + base; rows.forEach(r => { let x = X + W / 2 - r.reduce((a, i) => a + ws[i], 0) / 2; r.forEach(i => { ops.push({ k: 'r', x, y: y - base * .7, w: 7, h: 7, c: items[i][1] || '#ccc' }); T(items[i][0], x + 10, y); x += ws[i]; }); y += base * 1.5; }); if (pos === 'b') bot -= hh + 4; else top += hh + 4; }
    else { const mw = Math.min(W * .4, Math.max(...ws)); let y = (top + bot) / 2 - items.length * base * .8 + base; items.forEach((it, i) => { ops.push({ k: 'r', x: R - mw, y: y - base * .7, w: 7, h: 7, c: it[1] || '#ccc' }); T(it[0], R - mw + 10, y); y += base * 1.6; }); R -= mw + 8; }
  }
  const showLab = s => s.lab && flag(kid(s.lab, 'showVal'), 'val'), labFmt = s => at(kid(s.lab, 'numFmt'), 'formatCode') || s.fmt;
  if (pie) {
    const s = series[0], sum = s.v.reduce((a, v) => a + Math.max(0, v || 0), 0) || 1, r = Math.max(5, Math.min(R - L, bot - top) / 2 - 4), cx = (L + R) / 2, cy = (top + bot) / 2, hole = s.type === 'doughnut' ? r * num(kid(s.t, 'holeSize'), 'val', 50) / 100 : 0; let a = (num(kid(s.t, 'firstSliceAng'), 'val') - 90) * Math.PI / 180;
    s.v.forEach((v, i) => { if (!(v > 0)) return; const f = v / sum, b = a + Math.min(f, .99999) * 2 * Math.PI, big = f > .5 ? 1 : 0, p = (q, z) => `${(cx + Math.cos(z) * q).toFixed(2)} ${(cy + Math.sin(z) * q).toFixed(2)}`, d = hole ? `M${p(r, a)}A${r} ${r} 0 ${big} 1 ${p(r, b)}L${p(hole, b)}A${hole} ${hole} 0 ${big} 0 ${p(hole, a)}Z` : `M${cx} ${cy}L${p(r, a)}A${r} ${r} 0 ${big} 1 ${p(r, b)}Z`; ops.push({ k: 'p', d, fill: s.dpt.get(i) || th.c['accent' + (i % 6 + 1)], st: '#ffffff', lw: 1 });
      if (s.lab) { const pc = flag(kid(s.lab, 'showPercent'), 'val'), cn = flag(kid(s.lab, 'showCatName'), 'val'), tx = [cn && s.cat ? s.cat[i] : '', showLab(s) ? fmtN(v, labFmt(s)) : '', pc ? Math.round(f * 100) + '%' : ''].filter(Boolean).join('; '), m = (a + b) / 2, q = hole ? (r + hole) / 2 : r * .66; if (tx) T(tx, cx + Math.cos(m) * q, cy + Math.sin(m) * q + base * .35, { al: 'c', c: '#ffffff', b: true }); } a = b; });
    return ops;
  }
  /* eixos */
  const axOf = s => axes.find(a => s.ax.includes(at(kid(a, 'axId'), 'val')) && a.localName === 'valAx' && (!/scatter|bubble/.test(s.type) || /l|r/.test(at(kid(a, 'axPos'), 'val')))), prim = axOf(series[0]), horiz = series[0].type === 'bar' && series[0].dir === 'bar', scat = /scatter|bubble/.test(series[0].type), n = Math.max(...series.map(s => s.v.length));
  const scale = (list, ax) => {
    let lo = 0, hi = 0; const pct = list.some(s => s.grp === 'percentStacked'), st = list.filter(s => /stacked/i.test(s.grp)); if (pct) return { lo: 0, hi: 1, st: .2, pct };
    for (let i = 0; i < n; i++) { let p = 0, m = 0; st.forEach(s => { const v = s.v[i] || 0; if (v > 0) p += v; else m += v; }); hi = Math.max(hi, p); lo = Math.min(lo, m); } list.filter(s => !st.includes(s)).forEach(s => s.v.forEach(v => { if (v !== null) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }));
    const mx = kid(ax, 'scaling', 'max'), mn = kid(ax, 'scaling', 'min'); if (hi === lo) hi = lo + 1; const nice = v => { const p = Math.pow(10, Math.floor(Math.log10(v))), q = v / p; return (q <= 1 ? 1 : q <= 2 ? 2 : q <= 5 ? 5 : 10) * p; }, step = kid(ax, 'majorUnit') ? num(kid(ax, 'majorUnit'), 'val') : nice((hi - lo) / 5); hi = mx ? num(mx, 'val') : Math.ceil(hi * 1.03 / step) * step; lo = mn ? num(mn, 'val') : Math.floor(lo / step) * step; return { lo, hi, st: step };
  };
  const secAx = axes.filter(a => a.localName === 'valAx' && a !== prim && series.some(s => axOf(s) === a)), S1 = scale(series.filter(s => !secAx.includes(axOf(s))), prim), S2 = secAx.length ? scale(series.filter(s => secAx.includes(axOf(s))), secAx[0]) : null;
  const hid = a => !a || flag(kid(a, 'delete'), 'val'), ticks = S => { const l = []; for (let v = S.lo; v <= S.hi + S.st * .01 && l.length < 40; v += S.st) l.push(+v.toPrecision(10)); return l; }, tf = (a, v, S) => (S.pct ? Math.round(v * 100) + '%' : fmtN(v, at(kid(a, 'numFmt'), 'formatCode') || series[0].fmt)), catAx = axes.find(a => a.localName !== 'valAx') || (scat ? axes.find(a => a !== prim) : null);
  const axT = a => { const t = a && kid(a, 'title'); return t ? allOf(t, 't').map(q => q.textContent).join('') : ''; }, cats = series[0].cat || Array.from({ length: n }, (_, i) => i + 1); let cl = Array.from({ length: n }, (_, i) => { const v = cats[i]; return v === null || v === undefined ? '' : cats.fmt && !/general/i.test(cats.fmt) && !isNaN(v) ? fmtN(v, cats.fmt) : String(v); });
  const yT = axT(horiz ? catAx : prim), xT = axT(horiz ? prim : catAx); if (xT) { T(xT, (L + R) / 2, bot - 2, { al: 'c' }); bot -= base * 1.6; } if (yT) { const w = textW(yT, fam, false, false, base), cy = (top + bot) / 2, cx = L + base * .8; ops.push({ k: 'g', rot: -90, cx, cy, ops: [{ k: 't', x: cx - w / 2, y: cy + base * .35, s: base, str: yT, f: fam, c: grey }] }); L += base * 1.7; }
  if (horiz) { if (!hid(catAx)) L += Math.min(W * .4, Math.max(...cl.map(c => textW(c, fam, false, false, base)))) + 6; if (!hid(prim)) bot -= base * 1.7; R -= 10; }
  else { if (!hid(prim)) L += Math.max(...ticks(S1).map(v => textW(tf(prim, v, S1), fam, false, false, base))) + 6; if (S2 && !hid(secAx[0])) R -= Math.max(...ticks(S2).map(v => textW(tf(secAx[0], v, S2), fam, false, false, base))) + 6; }
  const pw = () => R - L; let tilt = false; if (!horiz && !hid(catAx) && !scat) { const mw = Math.max(...cl.map(c => textW(c, fam, false, false, base))); tilt = mw > pw() / n - 3; bot -= tilt ? Math.min(H * .3, mw * .72 + 8) : base * 1.7; } else if (scat) bot -= base * 1.7;
  const ph = bot - top, py = (v, S) => bot - (v - S.lo) / (S.hi - S.lo) * ph, px = (v, S) => L + (v - S.lo) / (S.hi - S.lo) * pw(), hl = (x0, y0, x1, y1, c = '#d9d9d9', w = .6) => ops.push({ k: 'p', d: `M${x0} ${y0}L${x1} ${y1}`, st: c, lw: w });
  const grid = prim && kid(prim, 'majorGridlines'); ticks(S1).forEach(v => { if (horiz) { if (grid) hl(px(v, S1), top, px(v, S1), bot); if (!hid(prim)) T(tf(prim, v, S1), px(v, S1), bot + base * 1.25, { al: 'c' }); } else { if (grid) hl(L, py(v, S1), R, py(v, S1)); if (!hid(prim)) T(tf(prim, v, S1), L - 4, py(v, S1) + base * .35, { al: 'r' }); } }); if (S2 && !hid(secAx[0])) ticks(S2).forEach(v => T(tf(secAx[0], v, S2), R + 4, py(v, S2) + base * .35));
  const bars = series.filter(s => s.type === 'bar'), stk = bars.some(s => /stacked/i.test(s.grp)), slot = (horiz ? ph : pw()) / Math.max(1, n), nb = stk ? 1 : bars.length, ov = bars[0] ? bars[0].ov / 100 : 0, bw = bars.length ? slot / ((stk ? 1 : nb - (nb - 1) * ov) + bars[0].gap / 100) : 0, tot = i => series.filter(s => s.grp === 'percentStacked').reduce((a, s) => a + Math.abs(s.v[i] || 0), 0) || 1, rev = horiz && at(kid(catAx, 'scaling', 'orientation'), 'val') === 'maxMin', cpos = i => (horiz ? (rev ? top + slot * (i + .5) : bot - slot * (i + .5)) : L + slot * (i + .5));
  const up = new Array(n).fill(0), dn = new Array(n).fill(0), late = [];
  bars.forEach((s, si) => { const S = secAx.includes(axOf(s)) ? S2 : S1; s.v.forEach((v, i) => { if (v === null) return; if (s.grp === 'percentStacked') v /= tot(i); let a = 0, b = v; if (stk) { if (v >= 0) { a = up[i]; b = up[i] += v; } else { a = dn[i]; b = dn[i] += v; } } a = clamp(a, S.lo, S.hi); const e = clamp(b, S.lo, S.hi), full = bw * (stk ? 1 : nb - (nb - 1) * ov), off = -full / 2 + (stk ? 0 : (horiz && !rev ? si : si) * bw * (1 - ov)), c = s.dpt.get(i) || s.c;
    if (horiz) { const y = rev ? cpos(i) + off : cpos(i) - off - bw, x0 = px(Math.min(a, e), S), x1 = px(Math.max(a, e), S); if (c) ops.push({ k: 'r', x: x0, y, w: x1 - x0, h: bw, c }); if (showLab(s)) late.push(() => T(fmtN(s.v[i], labFmt(s)), stk ? (x0 + x1) / 2 : x1 + 3, y + bw / 2 + base * .35, stk ? { al: 'c', c: '#ffffff' } : {})); }
    else { const x = cpos(i) + off, y0 = py(Math.max(a, e), S), y1 = py(Math.min(a, e), S); if (c) ops.push({ k: 'r', x, y: y0, w: bw, h: y1 - y0, c }); if (showLab(s)) late.push(() => T(fmtN(s.v[i], labFmt(s)), x + bw / 2, stk ? (y0 + y1) / 2 + base * .35 : y0 - 2.5, { al: 'c', c: stk ? '#ffffff' : grey })); } }); });
  const sx = scat ? scale([{ v: series.flatMap(s => (s.cat || s.v.map((_, i) => i + 1)).map(Number)), grp: '' }], catAx) : null, acc = new Array(n).fill(0); if (scat) { const all = series.flatMap(s => (s.cat || []).map(Number)); if (!kid(catAx, 'scaling', 'min') && Math.min(...all) > 0 && Math.min(...all) > (Math.max(...all) - Math.min(...all)) * .5) { const m = Math.min(...all); sx.st = (sx.hi - m) / 5; sx.st = +sx.st.toPrecision(1) || 1; sx.lo = Math.floor(m / sx.st) * sx.st; sx.hi = Math.ceil(Math.max(...all) / sx.st) * sx.st; } }
  series.filter(s => s.type !== 'bar').forEach(s => { const S = secAx.includes(axOf(s)) ? S2 : S1, st = /stacked/i.test(s.grp), P = [], B = []; s.v.forEach((v, i) => { const x = scat ? px(+(s.cat ? s.cat[i] : i + 1), sx) : cpos(i); if (v === null) return P.push(null); if (s.grp === 'percentStacked') v /= tot(i); B.push([x, py(st ? acc[i] : Math.max(0, S.lo), S)]); if (st) v = acc[i] += v; P.push([x, py(clamp(v, S.lo, S.hi), S), i]); }); const Q = P.filter(Boolean); if (!Q.length) return; let d = ''; P.forEach((p, i) => { if (p) d += (i && P[i - 1] ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2); });
    if (s.type === 'area') ops.push({ k: 'p', d: 'M' + Q.map(p => p[0] + ' ' + p[1]).join('L') + 'L' + B.reverse().map(p => p.join(' ')).join('L') + 'Z', fill: s.c || '#ccc' }); else { const only = scat && at(kid(s.t, 'scatterStyle'), 'val') === 'lineMarker' && !s.ln.c; if (s.ln.c && !only) ops.push({ k: 'p', d, st: s.ln.c, lw: s.ln.w || 2, round: true }); if (s.mark !== 'none' && (scat || s.mark || flag(kid(s.t, 'marker'), 'val'))) Q.forEach(p => ops.push({ k: 'p', d: `M${p[0] - 2.6} ${p[1]}a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0`, fill: s.ln.c || s.c || '#4472c4' })); }
    if (showLab(s)) Q.forEach(p => late.push(() => T(fmtN(s.v[p[2]], labFmt(s)), p[0], p[1] - 5, { al: 'c' }))); });
  if (horiz) hl(px(Math.max(0, S1.lo), S1), top, px(Math.max(0, S1.lo), S1), bot, '#bfbfbf', .8); else hl(L, py(clamp(0, S1.lo, S1.hi), S1), R, py(clamp(0, S1.lo, S1.hi), S1), '#bfbfbf', .8);
  if (!hid(catAx)) { if (scat) ticks(sx).forEach(v => T(fmtN(v, at(kid(catAx, 'numFmt'), 'formatCode')), px(v, sx), bot + base * 1.25, { al: 'c' })); else cl.forEach((c, i) => { if (!c) return; if (horiz) T(c, L - 4, cpos(i) + base * .35, { al: 'r' }); else if (tilt) { let z = c; while (z.length > 3 && textW(z, fam, false, false, base) > H * .4) z = z.slice(0, -2); if (z !== c) z += '…'; const w = textW(z, fam, false, false, base), x = cpos(i) + 3, y = bot + base; ops.push({ k: 'g', rot: -45, cx: x, cy: y, ops: [{ k: 't', x: x - w, y, s: base, str: z, f: fam, c: grey }] }); } else T(c, cpos(i), bot + base * 1.25, { al: 'c' }); }); }
  late.forEach(f => f()); return ops;
}
/** Tamanho de letra do gráfico: o geral, senão o dos eixos ou da legenda. */
function chartSize(cs, d) { const g = allOf(kid(cs, 'txPr'), 'defRPr')[0], q = g && at(g, 'sz') ? [g] : ['catAx', 'valAx', 'legend'].flatMap(k => allOf(cs, k)).flatMap(a => allOf(kid(a, 'txPr'), 'defRPr')).filter(x => at(x, 'sz')); return q.length ? num(q[0], 'sz') / 100 : d; }
