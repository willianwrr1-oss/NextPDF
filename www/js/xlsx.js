'use strict';
/* ===== PDF para Excel, no próprio aparelho =====
   1. readPage: percorre os comandos de desenho da página e anota linhas, fundos, imagens e cada letra com sua posição.
   2. layoutPage: descobre as células (tabelas com linhas) e as colunas (tabelas sem linhas).
   3. buildSheet: monta uma grade única, com as medidas do PDF em pontos.
   4. writeXlsx: grava o arquivo .xlsx. */

const XF = { MIN_LINE: 3 };
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const app = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const hex3 = a => '#' + [a[0], a[1], a[2]].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const median = l => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

/** Nome de fonte do Excel, negrito e itálico a partir da fonte do PDF. */
function excelFont(f) {
  const raw = String((f && f.name) || '').replace(/^[A-Z]{6}\+/, ''), n = raw.toLowerCase().replace(/[\s_]/g, '');
  const bold = !!(f && (f.bold || f.black)) || /bold|black|heavy|semibold|demi/.test(n), ital = !!(f && f.italic) || /ital|obli/.test(n);
  const T = [[/liberationsans|arial|helvet|nimbussan|arimo/, 'Arial'], [/timesnew|times|liberationserif|nimbusrom|tinos/, 'Times New Roman'], [/couriernew|courier|liberationmono|nimbusmon|cousine/, 'Courier New'],
    [/calibri|carlito/, 'Calibri'], [/cambria|caladea/, 'Cambria'], [/verdana|dejavusans(?!mono)/, 'Verdana'], [/tahoma/, 'Tahoma'], [/segoe/, 'Segoe UI'], [/georgia/, 'Georgia'], [/trebuchet/, 'Trebuchet MS'], [/garamond/, 'Garamond'], [/consol/, 'Consolas'], [/centurygothic/, 'Century Gothic'], [/franklin/, 'Franklin Gothic Book'], [/aptos/, 'Aptos'], [/roboto/, 'Roboto'], [/opensans/, 'Open Sans'], [/montserrat/, 'Montserrat']];
  const hit = T.find(([r]) => r.test(n)); let name = hit ? hit[1] : f && f.isMonospace ? 'Courier New' : f && f.isSerifFont ? 'Times New Roman' : 'Arial';
  if (name === 'Arial' && /arialnarrow|narrow/.test(n)) name = 'Arial Narrow';
  return { name, b: bold, i: ital };
}

/** Lê uma página. Coordenadas de saída: pontos, origem no canto superior esquerdo, página já na posição de leitura. */
async function readPage(page, turn = 0) {
  const O = pdfjsLib.OPS, rotation = (page.rotate + turn) % 360, vp = page.getViewport({ scale: 1, rotation }), ops = await page.getOperatorList();
  const W = vp.width, H = vp.height, segs = [], fills = [], chars = [], images = [], rounds = [], vect = [];
  let g = { m: vp.transform.slice(), fc: '#000000', sc: '#000000', lw: 1, dash: false, fa: 1, sa: 1, clip: [0, 0, W, H], font: null, fs: 1, cs: 0, ws: 0, hs: 1, lead: 0, rise: 0, tr: 0 };
  const st = []; let tm = [1, 0, 0, 1, 0, 0], tl = tm, path = [], cur = [0, 0], pend = false, order = 0;
  const save = () => st.push({ ...g }), restore = () => { if (st.length) g = st.pop(); };
  const isect = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  const getFont = n => { try { return page.commonObjs.get(n); } catch (e) { try { return page.objs.get(n); } catch (e2) { return null; } } };
  const seg = (a, b, w, c, dash) => {
    let [x0, y0] = a, [x1, y1] = b; const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), k = g.clip;
    if (dx > .8 && dy > .8) return;                                       // linha inclinada: não é borda
    if (dx >= dy) { const y = (y0 + y1) / 2, p = Math.max(Math.min(x0, x1), k[0]), q = Math.min(Math.max(x0, x1), k[2]); if (q - p < XF.MIN_LINE || y < k[1] - 1 || y > k[3] + 1) return; segs.push({ h: 1, p: y, a: p, b: q, w, c, dash, z: order++ }); }
    else { const x = (x0 + x1) / 2, p = Math.max(Math.min(y0, y1), k[1]), q = Math.min(Math.max(y0, y1), k[3]); if (q - p < XF.MIN_LINE || x < k[0] - 1 || x > k[2] + 1) return; segs.push({ h: 0, p: x, a: p, b: q, w, c, dash, z: order++ }); }
  };
  const box = sub => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of sub.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; };
  const isRect = sub => { if (sub.curve || sub.pts.length < 4) return false; const b = box(sub); return sub.pts.every(([x, y]) => (Math.abs(x - b[0]) < .6 || Math.abs(x - b[2]) < .6) && (Math.abs(y - b[1]) < .6 || Math.abs(y - b[3]) < .6)); };
  const paint = (fill, stroke) => {
    if ((fill && g.fa > .04) || (stroke && g.sa > .04)) for (const s of path) { if (isRect(s) || s.pts.length < 2) continue; const b = box(s), w = b[2] - b[0], hh = b[3] - b[1], c = isect(b, g.clip); if (c[2] - c[0] < .5 && c[3] - c[1] < .5) continue; const edge = s.curve && s.pts.length > 7 && w > 14 && hh > 9 && s.pts.every(([x, y]) => Math.abs(x - b[0]) < .8 || Math.abs(x - b[2]) < .8 || Math.abs(y - b[1]) < .8 || Math.abs(y - b[3]) < .8); if (edge) rounds.push({ x0: b[0], y0: b[1], x1: b[2], y1: b[3], c: fill ? mixWhite(g.fc, g.fa) : null, st: stroke ? mixWhite(g.sc, g.sa) : null, w: g.lw, z: order++ }); else if (s.curve || fill || (w > .8 && hh > .8)) vect.push({ x0: c[0], y0: c[1], x1: c[2], y1: c[3], fill: !!fill, n: s.pts.length }); }
    if (fill && g.fa > .04) for (const s of path) {
      const b = box(s), w = b[2] - b[0], hh = b[3] - b[1]; if (!isRect(s)) continue;
      if (hh <= 2.6 && w > XF.MIN_LINE * 1.5) { seg([b[0], (b[1] + b[3]) / 2], [b[2], (b[1] + b[3]) / 2], Math.max(hh, .3), mixWhite(g.fc, g.fa)); continue; }
      if (w <= 2.6 && hh > XF.MIN_LINE * 1.5) { seg([(b[0] + b[2]) / 2, b[1]], [(b[0] + b[2]) / 2, b[3]], Math.max(w, .3), mixWhite(g.fc, g.fa)); continue; }
      const c = isect(b, g.clip); if (c[2] - c[0] > 2 && c[3] - c[1] > 2) fills.push({ x0: c[0], y0: c[1], x1: c[2], y1: c[3], c: mixWhite(g.fc, g.fa), z: order++ });
    }
    if (stroke && g.sa > .04) { const k = Math.sqrt(Math.abs(g.m[0] * g.m[3] - g.m[1] * g.m[2])), w = Math.max(.25, g.lw * k), c = mixWhite(g.sc, g.sa);
      for (const s of path) { if (s.curve) continue; for (let i = 1; i < s.pts.length; i++) seg(s.pts[i - 1], s.pts[i], w, c, g.dash); if (s.closed && s.pts.length > 2) seg(s.pts[s.pts.length - 1], s.pts[0], w, c, g.dash); } }
  };
  const endPath = () => { if (pend) { if (path.length) { let b = null; for (const s of path) { const q = box(s); b = b ? [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])] : q; } g.clip = isect(g.clip, b); } pend = false; } path = []; };
  const show = glyphs => {
    const f = g.font, fm = (f && f.fontMatrix) || [.001, 0, 0, .001, 0, 0], k = fm[0], base = mul(g.m, tm), dirX = Math.hypot(base[0], base[1]) || 1, dirY = Math.hypot(base[2], base[3]) || 1;
    const size = g.fs * dirY, ang = Math.round(Math.atan2(base[1], base[0]) * 180 / Math.PI), vis = g.tr !== 3 && g.tr !== 7; let x = 0;
    for (const q of glyphs) {
      if (typeof q === 'number') { x -= q * g.fs * .001 * g.hs; continue; }
      if (!q) continue;
      const w = (q.width || 0) * k * g.fs, adv = (w + g.cs + (q.isSpace ? g.ws : 0)) * g.hs, u = q.unicode || '';
      if (u && u !== '\u00ad') { const [px, py] = app(base, x, g.rise); if (px > g.clip[0] - 3 && px < g.clip[2] + 3 && py > g.clip[1] - 3 && py < g.clip[3] + size + 3) chars.push({ u, x: px, y: py, w: Math.abs(w * g.hs * dirX), s: size, a: ang, f, c: g.fc, sp: !u.trim(), vis, z: order }); }
      x += adv;
    }
    tm = mul(tm, [1, 0, 0, 1, x, 0]);
  };
  const setGS = l => { for (const [k, v] of l) { if (k === 'LW') g.lw = v; else if (k === 'D') g.dash = !!(v[0] && v[0].length); else if (k === 'ca') g.fa = v; else if (k === 'CA') g.sa = v; else if (k === 'Font') { g.font = getFont(v[0]); g.fs = v[1]; } } };
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], a = ops.argsArray[i];
    switch (fn) {
      case O.save: save(); break;
      case O.restore: restore(); break;
      case O.transform: g.m = mul(g.m, a); break;
      case O.setLineWidth: g.lw = a[0]; break;
      case O.setDash: g.dash = !!(a[0] && a[0].length && a[0].some(v => v > 0)); break;
      case O.setGState: setGS(a[0]); break;
      case O.setFillRGBColor: g.fc = hex3(a); break;
      case O.setStrokeRGBColor: g.sc = hex3(a); break;
      case O.setFillColorN: g.fc = '#d9d9d9'; break;
      case O.constructPath: {
        const [oo, c] = a; let j = 0;
        for (const o of oo) {
          if (o === O.rectangle) { const [x, y, w, hh] = [c[j], c[j + 1], c[j + 2], c[j + 3]]; j += 4; path.push({ pts: [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]].map(p => app(g.m, p[0], p[1])), closed: true }); cur = [x, y]; }
          else if (o === O.moveTo) { cur = [c[j++], c[j++]]; path.push({ pts: [app(g.m, ...cur)] }); }
          else if (o === O.lineTo) { cur = [c[j++], c[j++]]; const s = path[path.length - 1]; if (s) s.pts.push(app(g.m, ...cur)); }
          else if (o === O.curveTo) { const s = path[path.length - 1]; if (s) { s.curve = true; for (let q = 0; q < 3; q++) s.pts.push(app(g.m, c[j + q * 2], c[j + q * 2 + 1])); } j += 6; }
          else if (o === O.curveTo2 || o === O.curveTo3) { const s = path[path.length - 1]; if (s) { s.curve = true; s.pts.push(app(g.m, c[j], c[j + 1]), app(g.m, c[j + 2], c[j + 3])); } j += 4; }
          else if (o === O.closePath) { const s = path[path.length - 1]; if (s) s.closed = true; }
        }
        break;
      }
      case O.stroke: paint(false, true); endPath(); break;
      case O.closeStroke: if (path.length) path[path.length - 1].closed = true; paint(false, true); endPath(); break;
      case O.fill: case O.eoFill: paint(true, false); endPath(); break;
      case O.fillStroke: case O.eoFillStroke: paint(true, true); endPath(); break;
      case O.closeFillStroke: case O.closeEOFillStroke: if (path.length) path[path.length - 1].closed = true; paint(true, true); endPath(); break;
      case O.endPath: endPath(); break;
      case O.clip: case O.eoClip: pend = true; break;
      case O.beginText: tm = tl = [1, 0, 0, 1, 0, 0]; break;
      case O.setFont: g.font = getFont(a[0]); g.fs = a[1]; if (g.fs < 0) { g.fs = -g.fs; g.neg = true; } break;
      case O.setCharSpacing: g.cs = a[0]; break;
      case O.setWordSpacing: g.ws = a[0]; break;
      case O.setHScale: g.hs = a[0] / 100; break;
      case O.setLeading: g.lead = -a[0]; break;
      case O.setTextRise: g.rise = a[0]; break;
      case O.setTextRenderingMode: g.tr = a[0]; break;
      case O.moveText: tl = tm = mul(tl, [1, 0, 0, 1, a[0], a[1]]); break;
      case O.setLeadingMoveText: g.lead = a[1]; tl = tm = mul(tl, [1, 0, 0, 1, a[0], a[1]]); break;
      case O.setTextMatrix: tl = tm = a.slice(0, 6); break;
      case O.nextLine: tl = tm = mul(tl, [1, 0, 0, 1, 0, g.lead]); break;
      case O.showText: case O.showSpacedText: show(a[0]); break;
      case O.nextLineShowText: tl = tm = mul(tl, [1, 0, 0, 1, 0, g.lead]); show(a[0]); break;
      case O.nextLineSetSpacingShowText: g.ws = a[0]; g.cs = a[1]; tl = tm = mul(tl, [1, 0, 0, 1, 0, g.lead]); show(a[2]); break;
      case O.paintFormXObjectBegin: save(); if (Array.isArray(a[0]) && a[0].length === 6) g.m = mul(g.m, a[0]); if (a[1]) g.clip = isect(g.clip, box({ pts: [[a[1][0], a[1][1]], [a[1][2], a[1][1]], [a[1][2], a[1][3]], [a[1][0], a[1][3]]].map(p => app(g.m, p[0], p[1])) })); break;
      case O.paintFormXObjectEnd: restore(); break;
      case O.beginAnnotation: save(); g.m = mul(mul(vp.transform, a[2]), a[3]); g.clip = [0, 0, W, H]; g.fc = g.sc = '#000000'; g.lw = 1; break;
      case O.endAnnotation: restore(); break;
      case O.paintImageXObject: case O.paintInlineImageXObject: case O.paintJpegXObject: case O.paintImageMaskXObject: {
        if (fn === undefined) break; const b = isect(box({ pts: [[0, 0], [1, 0], [1, 1], [0, 1]].map(p => app(g.m, p[0], p[1])) }), g.clip); if (b[2] - b[0] > 6 && b[3] - b[1] > 6) images.push({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] }); break;
      }
    }
  }
  /* tabela deitada na página: lê de novo com a página desvirada */
  const vis = chars.filter(c => c.vis && !c.sp), n = a => vis.filter(c => Math.abs(c.a - a) < 3).length;
  if (!turn && vis.length > 20) for (const [a, t] of [[-90, 90], [90, 270]]) if (n(a) > vis.length * .7) return readPage(page, t);
  return { W, H, segs, fills, chars, images, rotation, rounds, vect };
}
function mixWhite(c, a) { if (a >= .99) return c; const v = [1, 3, 5].map(i => parseInt(c.substr(i, 2), 16)); return hex3(v.map(x => x * a + 255 * (1 - a))); }

/* ===== Texto: letras -> palavras -> trechos ===== */
/** Trechos horizontais: letras seguidas da mesma linha, sem espaço maior que o de uma separação de colunas. */
function makeRuns(chars, cut) {
  const out = [], list = chars.filter(c => c.a === 0 && c.vis).sort((a, b) => a.y - b.y || a.x - b.x), lines = [];
  for (const c of list) {                                                  // agrupa por linha de base
    let L = null; for (let i = lines.length - 1; i >= 0 && i > lines.length - 12; i--) if (Math.abs(lines[i].y - c.y) < Math.min(lines[i].s, c.s) * .22) { L = lines[i]; break; }
    if (!L) lines.push(L = { y: c.y, s: c.s, ch: [] }); L.ch.push(c); L.s = Math.max(L.s, c.s);
  }
  for (const L of lines) {
    L.ch.sort((a, b) => a.x - b.x); let r = null, end = 0, gap = false;
    const ch = L.ch.filter((c, i) => !(i && !c.sp && c.u === L.ch[i - 1].u && Math.abs(c.x - L.ch[i - 1].x) < .35 * Math.min(1, c.w || 1)));   // negrito falso: letra repetida
    for (const c of ch) {
      if (c.sp) { gap = true; continue; }
      const d = r ? c.x - end : 0, far = r && (d > c.s * .95 || (cut && cut(end, c.x, c.y)));
      if (!r || far) { r = { x0: c.x, x1: c.x, y: L.y, s: c.s, ch: [] }; out.push(r); }
      else if (d > c.s * .17 || (gap && d > c.s * .08)) r.ch.push({ ...c, u: ' ', w: 0, sp: true, soft: !gap, from: end });
      r.ch.push(c); end = c.x + c.w; r.x1 = Math.max(r.x1, end); r.s = Math.max(r.s, c.s); gap = false;
    }
  }
  out.forEach(sealRun); return out;
}
function sealRun(r) { r.text = r.ch.map(c => c.u).join(''); r.top = r.y - r.s * .92; r.bot = r.y + r.s * .24; return r; }
/** Separa o trecho nos vãos escolhidos (duas colunas quase encostadas). */
function splitRun(r, at) {
  const out = []; let cur = null;
  for (const c of r.ch) { if (c.sp && at.some(v => v > c.from - .6 && v < c.x + .6)) { cur = null; continue; } if (!cur) out.push(cur = { ...r, ch: [], x0: c.x }); cur.ch.push(c); cur.x1 = c.x + c.w; }
  return out.map(sealRun);
}
/** Textos em pé (90° ou -90°), agrupados por coluna. */
function verticalRuns(chars) {
  const out = [];
  for (const ang of [-90, 90]) {
    const l = chars.filter(c => c.vis && Math.abs(c.a - ang) < 3).sort((a, b) => a.x - b.x || (ang < 0 ? b.y - a.y : a.y - b.y)), cols = [];
    for (const c of l) { let q = cols.find(k => Math.abs(k.x - c.x) < c.s * .3); if (!q) cols.push(q = { x: c.x, ch: [] }); q.ch.push(c); }
    for (const q of cols) {
      q.ch.sort((a, b) => (ang < 0 ? b.y - a.y : a.y - b.y)); let r = null, end = 0, gap = false;
      for (const c of q.ch) { if (c.sp) { gap = true; continue; } const p = ang < 0 ? -c.y : c.y, d = r ? p - end : 0;
        if (!r || d > c.s * 1.2) { r = { v: ang, s: c.s, ch: [], x: c.x, a: p, b: p }; out.push(r); } else if (d > c.s * .17 || (gap && d > c.s * .05)) r.ch.push({ ...c, u: ' ', sp: true });
        r.ch.push(c); end = p + c.w; r.b = end; gap = false; }
    }
  }
  for (const r of out) { r.text = r.ch.map(c => c.u).join(''); if (r.v < 0) { r.x0 = r.x - r.s * .9; r.x1 = r.x + r.s * .2; r.top = -r.b; r.bot = -r.a; } else { r.x0 = r.x - r.s * .2; r.x1 = r.x + r.s * .9; r.top = r.a; r.bot = r.b; } r.y = r.bot; }
  return out;
}

/* ===== Grade ===== */
/** Junta valores próximos e devolve os centros. Os de maior peso mandam na posição. */
function cluster(vals, tol) {
  const s = vals.slice().sort((a, b) => a[0] - b[0]), out = []; let g = [];
  const flush = () => { if (!g.length) return; const m = Math.max(...g.map(v => v[1])), t = g.filter(v => v[1] === m); out.push(t.reduce((a, v) => a + v[0], 0) / t.length); g = []; };
  for (const v of s) { if (g.length && v[0] - g[0][0] > tol) flush(); g.push(v); } flush(); return out;
}
const slotOf = (arr, v) => { let i = 0; while (i < arr.length - 2 && v >= arr[i + 1]) i++; return i; };
const nearIdx = (arr, v) => { let b = 0; for (let i = 1; i < arr.length; i++) if (Math.abs(arr[i] - v) < Math.abs(arr[b] - v)) b = i; return b; };

/** Tabelas desenhadas com linhas: junta as linhas que se tocam e monta as células de cada conjunto. */
function ruledTables(P) {
  const S0 = P.segs.filter(s => s.b - s.a > 4 && s.c !== '#ffffff'), T = 2.2, par = S0.map((_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  /* bordas de fundos vizinhos também separam células (tabelas só com cores) */
  const Hs = [], Vs = []; S0.forEach((s, i) => (s.h ? Hs : Vs).push(i));
  Vs.sort((a, b) => S0[a].p - S0[b].p);
  for (const i of Hs) { const s = S0[i]; for (const j of Vs) { const v = S0[j]; if (v.p > s.b + T) break; if (v.p >= s.a - T && v.a <= s.p + T && v.b >= s.p - T) par[find(i)] = find(j); } }
  const join = L => { L.sort((a, b) => S0[a].p - S0[b].p); for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length && S0[L[j]].p - S0[L[i]].p < 1.2; j++) if (S0[L[j]].a <= S0[L[i]].b + 1.5 && S0[L[j]].b >= S0[L[i]].a - 1.5) par[find(L[i])] = find(L[j]); };
  join(Hs); join(Vs);
  const G = new Map(); S0.forEach((s, i) => { const r = find(i); (G.get(r) || G.set(r, []).get(r)).push(s); });
  const out = [];
  for (const l of G.values()) {
    const hs = l.filter(s => s.h), vs = l.filter(s => !s.h); if (hs.length < 2 || vs.length < 2) continue;
    const xs = cluster(vs.map(s => [s.p, s.b - s.a]), 2), ys = cluster(hs.map(s => [s.p, s.b - s.a]), 2); if (xs.length < 2 || ys.length < 2) continue;
    const nx = xs.length - 1, ny = ys.length - 1, id = new Int32Array(nx * ny).map((_, i) => i), f = i => { while (id[i] !== i) i = id[i]; return i; };
    const cov = (list, p, a, b) => { let c = 0; for (const s of list) if (Math.abs(s.p - p) < 2.1) c += Math.max(0, Math.min(s.b, b) - Math.max(s.a, a)); return c > (b - a) * .55; };
    for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
      if (c < nx - 1 && !cov(vs, xs[c + 1], ys[r], ys[r + 1])) { const a = f(r * nx + c), b = f(r * nx + c + 1); if (a !== b) id[Math.max(a, b)] = Math.min(a, b); }
      if (r < ny - 1 && !cov(hs, ys[r + 1], xs[c], xs[c + 1])) { const a = f(r * nx + c), b = f((r + 1) * nx + c); if (a !== b) id[Math.max(a, b)] = Math.min(a, b); }
    }
    const M = new Map(); for (let i = 0; i < nx * ny; i++) { const k = f(i), r = Math.floor(i / nx), c = i % nx, q = M.get(k) || M.set(k, { r0: r, r1: r, c0: c, c1: c, n: 0 }).get(k); q.r0 = Math.min(q.r0, r); q.r1 = Math.max(q.r1, r); q.c0 = Math.min(q.c0, c); q.c1 = Math.max(q.c1, c); q.n++; }
    const cells = [];
    for (const q of M.values()) {
      if (q.n === (q.r1 - q.r0 + 1) * (q.c1 - q.c0 + 1)) cells.push({ x0: xs[q.c0], x1: xs[q.c1 + 1], y0: ys[q.r0], y1: ys[q.r1 + 1] });
      else for (let i = 0; i < nx * ny; i++) if (f(i) === f(q.r0 * nx + q.c0) || (M.get(f(i)) === q)) { const r = Math.floor(i / nx), c = i % nx; cells.push({ x0: xs[c], x1: xs[c + 1], y0: ys[r], y1: ys[r + 1], loose: true }); }
    }
    out.push({ x0: xs[0], x1: xs[nx], y0: ys[0], y1: ys[ny], cells, xs, ys });
  }
  return out.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
}

/** Região sem linhas: acha linhas de texto e colunas. Devolve caixas {x0,x1,y0,y1,runs}. */
function softChannels(rows) {
  /* vão sem o caractere de espaço, na mesma posição em várias linhas seguidas: são colunas diferentes */
  const n = rows.length; if (n < 4) return []; const gaps = [], words = rows.map(L => { const w = []; L.runs.forEach(r => { let a = r.x0, e = r.x0; r.ch.forEach(c => { if (c.sp) { w.push([a, c.from === undefined ? e : c.from]); a = null; if (c.from !== undefined) gaps.push([c.from, c.x, c.soft]); } else { if (a === null) a = c.x; e = c.x + c.w; } }); w.push([a, e]); }); return w; });
  const soft = gaps.filter(g => g[2]).length, strict = soft > gaps.length * .8 && gaps.length > n * 3, out = [];
  for (const g of cluster(gaps.map(q => [(q[0] + q[1]) / 2, 1]), 1.2)) {
    let clear = 0, hit = 0, both = 0; words.forEach(w => { if (w.some(q => q[0] < g - .4 && q[1] > g + .4)) return; clear++; if (w.some(q => q[1] <= g) && w.some(q => q[0] >= g)) both++; });
    hit = gaps.filter(q => q[2] && q[0] < g + .6 && q[1] > g - .6).length;
    if (clear >= n * (strict ? 1 : .9) && both >= n * .7 && hit >= n * (strict ? .95 : .6) && (!strict || n >= 6)) out.push(g);
  }
  return out;
}
/** Alinhamento de uma coluna pela posição da maioria dos textos. */
function columnAlign(list) {
  const near = v => { const m = median(v); return v.filter(x => Math.abs(x - m) < 1.1).length / v.length; };
  const l = near(list.map(b => b.x0)), r = near(list.map(b => b.x1)), c = near(list.map(b => (b.x0 + b.x1) / 2));
  if (list.length < 2) return null; if (l >= .55 && l >= r) return 'left'; if (r >= .55) return 'right'; if (c >= .55) return 'center'; return l >= r ? 'left' : 'right';
}
function freeRegion(runs, R, own) {
  if (!runs.length) return { boxes: [], cols: [] };
  const rows = []; for (const r of runs.slice().sort((a, b) => a.y - b.y)) { const L = rows.find(q => Math.abs(q.y - r.y) < Math.min(q.s, r.s) * .45); if (L) { L.runs.push(r); L.s = Math.max(L.s, r.s); L.top = Math.min(L.top, r.top); L.bot = Math.max(L.bot, r.bot); } else rows.push({ y: r.y, s: r.s, top: r.top, bot: r.bot, runs: [r] }); }
  rows.sort((a, b) => a.y - b.y); rows.forEach(L => L.runs.sort((a, b) => a.x0 - b.x0));
  /* blocos: linhas próximas em que ao menos duas têm vários trechos */
  const blocks = []; let b = null;
  for (const L of rows) { if (b && (own || L.top - b.bot < Math.max(L.s, b.s) * 2.1)) { b.rows.push(L); b.bot = L.bot; b.s = L.s; } else blocks.push(b = { rows: [L], bot: L.bot, s: L.s }); }
  const boxes = [], cols = [];
  for (const B of blocks) {
    const cand = B.rows.filter(L => L.runs.some(r => r.ch.some(c => c.sp))), ch = softChannels(B.rows.filter(L => L.runs.length > 1 || cand.length === B.rows.length));
    if (ch.length) B.rows.forEach(L => { L.runs = L.runs.flatMap(r => splitRun(r, ch)); });
    const multi = B.rows.filter(L => L.runs.length > 1); let edges = null;
    if (multi.length >= 1) {
      /* projeção: intervalos ocupados pelos trechos das linhas com colunas; o que sobra vazio separa as colunas */
      const iv = multi.flatMap(L => L.runs.map(r => [r.x0, r.x1])).sort((p, q) => p[0] - q[0]), wide = median(iv.map(v => v[1] - v[0])) * 5 + 60;
      const m = []; for (const v of iv.filter(v => v[1] - v[0] < wide)) { const l = m[m.length - 1]; if (l && v[0] < l[1] + .35) l[1] = Math.max(l[1], v[1]); else m.push(v.slice()); }
      if (m.length > 1) edges = m;
    }
    for (let i = 0; i < B.rows.length; i++) {
      const L = B.rows[i], hor = freeRegion.edges || [], at = (p, q, d) => { const m = hor.filter(v => v > p - 2 && v < q + 2); return m.length ? m.reduce((a, v) => (Math.abs(v - d) < Math.abs(a - d) ? v : a)) : d; };
      const up = i ? at(B.rows[i - 1].bot, L.top, (B.rows[i - 1].bot + L.top) / 2) : at(L.top - L.s * .9, L.top, L.top - .5), dn = i < B.rows.length - 1 ? at(L.bot, B.rows[i + 1].top, (L.bot + B.rows[i + 1].top) / 2) : at(L.bot, L.bot + L.s * .9, L.bot + .5);
      const Q = (own && own.find(c => L.y - L.s * .3 > c.y0 && L.y - L.s * .3 < c.y1)) || R; L.y0 = Math.max(Q.y0, up); L.y1 = Math.min(Q.y1, dn); if (own && Q !== R) { if (L.y0 - Q.y0 < L.s * .9) L.y0 = Q.y0; if (Q.y1 - L.y1 < L.s * .9) L.y1 = Q.y1; }
      if (!edges) { for (const r of L.runs) boxes.push({ x0: r.x0, x1: r.x1, y0: L.y0, y1: L.y1, runs: [r], free: true }); continue; }
      const used = new Map();
      for (const r of L.runs) { let a = edges.findIndex(e => r.x0 < e[1] + 1 && r.x1 > e[0] - 1), z = a; if (a < 0) { boxes.push({ x0: r.x0, x1: r.x1, y0: L.y0, y1: L.y1, runs: [r], free: true }); continue; } while (z + 1 < edges.length && r.x1 > edges[z + 1][0] + 1) z++;
        if (z > a && L.runs.length === 1) { boxes.push({ x0: r.x0, x1: r.x1, y0: L.y0, y1: L.y1, runs: [r], free: true }); continue; }
        const k = a; if (used.has(k)) { const q = used.get(k); q.runs.push(r); q.z = Math.max(q.z, z); } else used.set(k, { a, z, runs: [r] }); }
      for (const q of used.values()) boxes.push({ ea: q.a, ez: q.z, edges, y0: L.y0, y1: L.y1, runs: q.runs, col: true });
    }
    if (edges) {
      const al = edges.map((e, i) => { const l = boxes.filter(q => q.edges === edges && q.ea === i && q.ez === i).map(q => ({ x0: Math.min(...q.runs.map(r => r.x0)), x1: Math.max(...q.runs.map(r => r.x1)) })); return l.length ? { a: columnAlign(l), l: median(l.map(b => b.x0)), r: median(l.map(b => b.x1)) } : { a: null }; });
      /* limite entre colunas: colado no início da próxima se ela alinha à esquerda, no fim da anterior se alinha à direita */
      const lim = [Math.max(R.x0, edges[0][0] - 3)]; for (let i = 1; i < edges.length; i++) { const p = edges[i - 1][1], q = edges[i][0], A = al[i - 1].a, Z = al[i].a, g = q - p; lim.push(g < 5 ? (p + q) / 2 : A === 'right' && Z !== 'left' ? p + 2.4 : Z === 'left' && A !== 'right' ? q - 2.4 : (p + q) / 2); } lim.push(Math.min(R.x1, edges[edges.length - 1][1] + 3));
      for (const q of boxes) if (q.edges === edges) {
        q.x0 = lim[q.ea]; q.x1 = lim[q.ez + 1]; delete q.edges; if (q.ea !== q.ez) continue; const k = al[q.ea], x0 = Math.min(...q.runs.map(r => r.x0)), x1 = Math.max(...q.runs.map(r => r.x1)); if (!k.a) continue;
        q.al = Math.abs((k.a === 'right' ? x1 - k.r : k.a === 'left' ? x0 - k.l : 0)) < 2.5 ? k.a : Math.abs(x0 - k.l) < 1.5 ? 'left' : Math.abs(x1 - k.r) < 1.5 ? 'right' : Math.abs((x0 + x1) / 2 - (k.l + k.r) / 2) < 3 ? 'center' : null;
      }
      cols.push(...lim);
    }
  }
  return { boxes, cols };
}

/** Página -> caixas de conteúdo + limites de linhas e colunas. */
function layoutPage(P) {
  const tables = ruledTables(P), cellsAll = []; const taken = [];
  for (const t of tables) { t.cells = t.cells.filter(c => !taken.some(k => c.x0 > k.x0 - 1 && c.x1 < k.x1 + 1 && c.y0 > k.y0 - 1 && c.y1 < k.y1 + 1 && !(t.x0 > k.x0 + 1 || t.y0 > k.y0 + 1))); taken.push(t); }
  tables.forEach(t => t.cells.forEach(c => { c.t = t; c.runs = []; cellsAll.push(c); }));
  cellsAll.sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0));
  const vlines = P.segs.filter(s => !s.h && s.c !== '#ffffff'), cut = (x0, x1, y) => x1 - x0 > .5 && vlines.some(v => v.p > x0 - 1 && v.p < x1 + 1 && v.a < y - 2 && v.b > y - 4);
  const runs = [...makeRuns(P.chars, cut), ...verticalRuns(P.chars)].filter(r => r.text.trim()), rest = [];
  for (const r of runs) { const cx = (r.x0 + r.x1) / 2, cy = r.v ? (r.top + r.bot) / 2 : r.y - r.s * .33, c = cellsAll.find(q => cx > q.x0 && cx < q.x1 && cy > q.y0 && cy < q.y1); if (c) c.runs.push(r); else rest.push(r); }
  /* bordas horizontais (linhas e fundos) servem de limite entre as linhas de texto */
  freeRegion.edges = [...P.segs.filter(s => s.h && s.b - s.a > 12 && s.c !== '#ffffff').map(s => s.p), ...P.fills.filter(f => f.x1 - f.x0 > 6 && f.y1 - f.y0 > 5).flatMap(f => [f.y0, f.y1])];
  const boxes = [], X = [], Y = [];
  for (const t of tables) { t.xs.forEach(v => X.push([v, 9])); t.ys.forEach(v => Y.push([v, 9])); }
  /* células empilhadas de mesma largura com textos lado a lado: as colunas são achadas no conjunto */
  const side = c => { const l = c.runs.filter(r => !r.v), by = []; l.forEach(r => { const q = by.find(k => Math.abs(k.y - r.y) < r.s * .4); if (q) q.l.push(r); else by.push({ y: r.y, l: [r] }); }); let g = 0; by.forEach(q => { q.l.sort((a, b) => a.x0 - b.x0); for (let i = 1; i < q.l.length; i++) g = Math.max(g, (q.l[i].x0 - q.l[i - 1].x1) / q.l[i].s); }); return { n: by.filter(q => q.l.length > 1).length, g }; };
  const groups = new Map(); for (const c of cellsAll) { if (c.runs.length < 2 || c.runs.some(r => r.v)) continue; const q = side(c); if (!q.n) continue; const k = tables.indexOf(c.t) + ':' + Math.round(c.x0) + ':' + Math.round(c.x1); (groups.get(k) || groups.set(k, []).get(k)).push({ c, q }); }
  for (const l of groups.values()) {
    if (l.length < 2 && !(l[0].q.n > 1 || l[0].q.g > 2.2)) continue; const cs = l.map(q => q.c), R = { x0: cs[0].x0, x1: cs[0].x1, y0: Math.min(...cs.map(c => c.y0)), y1: Math.max(...cs.map(c => c.y1)) };
    const f = freeRegion(cs.flatMap(c => c.runs), R, cs); boxes.push(...f.boxes); f.cols.forEach(v => X.push([v, 3])); f.boxes.forEach(b => Y.push([b.y0, 2], [b.y1, 2])); cs.forEach(c => { c.runs = []; c.done = true; boxes.push({ ...c, empty: true }); });
  }
  for (const c of cellsAll) {
    if (c.done) continue;
    /* célula grande com várias colunas de texto dentro: trata como região sem linhas */
    const hr = c.runs.filter(r => !r.v), byY = new Map(); hr.forEach(r => { const k = [...byY.keys()].find(y => Math.abs(y - r.y) < r.s * .4); byY.set(k === undefined ? r.y : k, (byY.get(k) || 0) + 1); });
    const multi = [...byY.values()].filter(n => n > 1).length, big = byY.size;
    if (hr.length === c.runs.length && multi >= 2 || (hr.length === c.runs.length && big > 6 && c.y1 - c.y0 > 120)) { const f = freeRegion(hr, c); f.boxes.forEach(b => boxes.push({ ...b, holder: c })); f.cols.forEach(v => X.push([v, 3])); f.boxes.forEach(b => Y.push([b.y0, 2], [b.y1, 2])); c.runs = c.runs.filter(r => r.v); if (!c.runs.length) { c.split = true; boxes.push({ ...c, empty: true }); continue; } }
    boxes.push(c);
  }
  /* fundos coloridos também marcam limites */
  const page = P.W * P.H;
  for (const f of P.fills) { const w = f.x1 - f.x0, hh = f.y1 - f.y0; if (w * hh > page * .85 || w < 6 || hh < 5) continue; X.push([f.x0, 5], [f.x1, 5]); Y.push([f.y0, 5], [f.y1, 5]); }
  for (const s of P.segs) if (s.b - s.a > 12 && s.c !== '#ffffff') { (s.h ? Y : X).push([s.p, 7]); (s.h ? X : Y).push([s.a, 4], [s.b, 4]); }
  const f = freeRegion(rest.filter(r => !r.v), { x0: 0, x1: P.W, y0: 0, y1: P.H });
  f.cols.forEach(v => X.push([v, 3])); f.boxes.forEach(b => { boxes.push(b); Y.push([b.y0, 2], [b.y1, 2]); });
  rest.filter(r => r.v).forEach(r => { boxes.push({ x0: r.x0 - 1, x1: r.x1 + 1, y0: r.top - 1, y1: r.bot + 1, runs: [r] }); X.push([r.x0 - 1, 2], [r.x1 + 1, 2]); Y.push([r.top - 1, 2], [r.bot + 1, 2]); });
  return { P, boxes, X, Y, tables };
}

/* ===== Valores ===== */
const DAY0 = Date.UTC(1899, 11, 30);
/** Reconhece número, moeda, porcentagem e data. Só converte quando o Excel mostrar exatamente o mesmo texto. */
function parseValue(txt, loc) {
  const t = txt.replace(/\u00a0/g, ' ').trim(); if (!t || t.length > 28 || !/\d/.test(t)) return null;
  let m = /^(\d{1,2})([\/.-])(\d{1,2})\2(\d{4}|\d{2})$/.exec(t);
  if (m && (m[2] === '/' || m[4].length === 4)) {
    let d = +m[1], mo = +m[3], y = +m[4]; if (loc.mdy) [d, mo] = [mo, d]; if (m[4].length === 2) y += y < 70 ? 2000 : 1900;
    const u = Date.UTC(y, mo - 1, d), k = new Date(u); if (k.getUTCMonth() !== mo - 1 || k.getUTCDate() !== d || y < 1901) return null;
    const p = (s, c) => (s.length === 2 ? c + c : c), sep = m[2] === '/' ? '/' : '\\' + m[2], a = loc.mdy ? p(m[1], 'm') : p(m[1], 'd'), b = loc.mdy ? p(m[3], 'd') : p(m[3], 'm');
    return { v: (u - DAY0) / 864e5, f: a + sep + b + sep + (m[4].length === 4 ? 'yyyy' : 'yy') };
  }
  m = /^(\()?\s*([-–−+])?\s*(R\$|US\$|\$|€|£)?(\s*)([-–−])?(\d[\d.,]*)(\s*)(%|€)?\s*(\))?$/.exec(t); if (!m) return null;
  const [, op, sg, cur, csp, sg2, num, psp, suf, cl] = m; if (!!op !== !!cl || sg === '+') return null;
  const D = loc.dec, K = D === ',' ? '.' : ',', re = new RegExp('^(\\d{1,3}(?:\\' + K + '\\d{3})+|\\d+)(?:\\' + D + '(\\d+))?$').exec(num); if (!re) return null;
  const int = re[1], grp = int.includes(K), dec = re[2] || '', raw = int.split(K).join('');
  if (raw.length > 1 && raw[0] === '0') return null;                       // código com zero à esquerda
  if (raw.length + dec.length > 15 || (!grp && !dec && !cur && !suf && raw.length > 9)) return null;   // código longo
  let v = +(raw + (dec ? '.' + dec : '')); const neg = !!(op || sg || sg2);
  let f = (grp ? '#,##0' : '0') + (dec ? '.' + '0'.repeat(dec.length) : ''); if (suf === '%') { v = v / 100; v = +v.toPrecision(15); f += (psp ? '\\ ' : '') + '%'; } else if (suf) f += (psp ? '\\ ' : '') + '"€"';
  const pre = cur ? '"' + cur + '"' + (csp ? '\\ ' : '') : '';
  if (neg) { v = -v; f = pre + f + (op ? ';(' + pre + f + ')' : sg2 ? ';' + pre + '-' + f : ';-' + pre + f); } else f = pre + f;
  if (f === '0') f = 'General'; return { v, f };
}
/** Descobre se o documento usa vírgula ou ponto decimal, e a ordem da data. */
function guessLocale(texts) {
  let c = 0, p = 0, mdy = 0, dmy = 0;
  for (const t of texts) { if (/\d,\d{1,2}(?!\d)/.test(t) || /\d\.\d{3},\d/.test(t)) c++; if (/\d\.\d{1,2}(?![\d\/.])/.test(t) && !/\d\.\d{3}/.test(t) || /\d,\d{3}\.\d/.test(t)) p++; const m = /^(\d{1,2})\/(\d{1,2})\/\d{2,4}$/.exec(t.trim()); if (m) { if (+m[2] > 12) mdy++; if (+m[1] > 12) dmy++; } }
  return { dec: p > c ? '.' : ',', mdy: mdy > dmy };
}

/* ===== Montagem da planilha ===== */
/** layouts: páginas que entram nesta planilha, empilhadas. Resultado independente do formato do arquivo. */
function buildSheet(layouts, name, opt) {
  let off = 0; const X = [], Y = [], boxes = [], segs = [], fills = [], images = [];
  for (const L of layouts) {
    const mv = o => ({ ...o, y0: o.y0 + off, y1: o.y1 + off });
    L.X.forEach(v => X.push(v)); L.Y.forEach(([v, w]) => Y.push([v + off, w])); L.off = off;
    L.boxes.forEach(b => boxes.push({ ...mv(b), off })); L.P.fills.forEach(f => fills.push(mv(f))); L.P.images.forEach(i => images.push({ ...mv(i), src: L.P, sy: i.y0 }));
    L.P.segs.forEach(s => segs.push(s.h ? { ...s, p: s.p + off } : { ...s, a: s.a + off, b: s.b + off })); off += L.P.H;
  }
  const W = Math.max(...layouts.map(l => l.P.W));
  /* texto solto que não está em tabela: começa na coluna mais próxima; se não houver, cria a sua */
  const free = boxes.filter(b => b.free); let xs = cluster([[0, 10], [W, 10], ...X.filter(v => v[0] > 1 && v[0] < W - 1)], 2.6);
  for (const b of free) { const c = (b.x0 + b.x1) / 2, w = b.x1 - b.x0; b.mid = Math.abs(c - W / 2) < 4 && b.x0 > 60 && w < W * .8 && !free.some(o => o !== b && Math.abs(o.x0 - b.x0) < 1.2 && Math.abs(o.y0 - b.y0) < 60); if (b.mid) continue; if (!xs.some(x => x > b.x0 - 14 && x < b.x0 + 2)) { xs.push(b.x0 - 1); xs.sort((p, q) => p - q); } }
  let ys = cluster([[0, 10], [off, 10], ...Y.filter(v => v[0] > 1 && v[0] < off - 1)], 1.6);
  /* linhas com mais de 400 pt não existem no Excel */
  for (let i = 1; i < ys.length; i++) while (ys[i] - ys[i - 1] > 400) ys.splice(i, 0, ys[i - 1] + 380);
  const nc = xs.length - 1, nr = ys.length - 1, grid = Array.from({ length: nr }, () => new Array(nc).fill(null)), merges = [];
  const place = (b, r0, r1, c0, c1) => { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (grid[r][c]) return false; const cell = { r0, r1, c0, c1, box: b }; for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[r][c] = cell; if (r1 > r0 || c1 > c0) merges.push(cell); return true; };
  const span = (arr, a, b) => { let i = nearIdx(arr, a), j = nearIdx(arr, b) - 1; if (j < i) { i = slotOf(arr, (a + b) / 2); j = i; } return [i, j]; };
  for (const b of boxes.filter(b => !b.free && !b.empty && b.runs.length).concat(boxes.filter(b => !b.free && !b.empty && !b.runs.length && !b.loose))) {
    const [c0, c1] = span(xs, b.x0, b.x1), [r0, r1] = span(ys, b.y0, b.y1);
    if (place(b, r0, r1, c0, c1)) continue; if (!b.runs.length) continue;
    /* espaço já ocupado: usa a primeira casa livre a partir do início do texto */
    const r = slotOf(ys, b.runs[0].y + b.off - b.runs[0].s * .3); let c = slotOf(xs, b.runs[0].x0 + 1); while (c < nc && grid[r][c]) c++;
    if (c < nc) place(b, r, r, c, c); else if (grid[r][slotOf(xs, b.runs[0].x0 + 1)]) grid[r][slotOf(xs, b.runs[0].x0 + 1)].box.runs.push(...b.runs);
  }
  for (const b of free) {
    const r = slotOf(ys, (b.y0 + b.y1) / 2); let c0, c1;
    if (b.mid && grid[r].every(q => !q) && place({ ...b, al: 'center' }, r, r, 0, nc - 1)) continue;
    if (b.mid) { c0 = slotOf(xs, b.x0); c1 = slotOf(xs, b.x1); while (c0 > 0 && c1 < nc - 1 && (xs[c0] + xs[c1 + 1]) / 2 - W / 2 > 3) c0--; while (c1 < nc - 1 && W / 2 - (xs[c0] + xs[c1 + 1]) / 2 > 3) c1++; b.al = 'center'; }
    else { c0 = slotOf(xs, b.x0 + 2.2); c1 = c0; }
    if (!place(b, r, r, c0, c1)) { let c = c0; while (c < nc && grid[r][c]) c++; if (c < nc) place(b, r, r, c, c); else if (grid[r][c0]) { const q = grid[r][c0].box; q.runs = [...q.runs, ...b.runs]; } }
  }
  /* fundo e bordas de cada casa da grade */
  fills.sort((a, b) => a.z - b.z); const bg = [];
  for (let r = 0; r < nr; r++) { const row = []; for (let c = 0; c < nc; c++) { const cx = (xs[c] + xs[c + 1]) / 2, cy = (ys[r] + ys[r + 1]) / 2; let k = null; for (const f of fills) if (cx > f.x0 && cx < f.x1 && cy > f.y0 && cy < f.y1) k = f.c; row.push(k === '#ffffff' ? null : k); } bg.push(row); }
  /* célula mesclada: o fundo é o que está atrás do texto */
  for (const m of merges) { const r = m.box.runs && m.box.runs[0]; if (!r) continue; const cx = (r.x0 + r.x1) / 2, cy = (r.v ? (r.top + r.bot) / 2 : r.y - r.s * .33) + m.box.off; let k = null; for (const f of fills) if (cx > f.x0 && cx < f.x1 && cy > f.y0 && cy < f.y1) k = f.c; if (k && k !== '#ffffff') for (let a = m.r0; a <= m.r1; a++) for (let c = m.c0; c <= m.c1; c++) bg[a][c] = k; }
  const hb = Array.from({ length: nr + 1 }, () => new Array(nc).fill(null)), vb = Array.from({ length: nr }, () => new Array(nc + 1).fill(null));
  for (const s of segs) {
    if (s.c === '#ffffff') continue; const e = { w: s.w, c: s.c, d: s.dash };
    if (s.h) { const r = nearIdx(ys, s.p); if (Math.abs(ys[r] - s.p) > 3) continue; for (let c = 0; c < nc; c++) { const o = Math.min(s.b, xs[c + 1]) - Math.max(s.a, xs[c]); if (o > (xs[c + 1] - xs[c]) * .5 && (!hb[r][c] || hb[r][c].w < s.w)) hb[r][c] = e; } }
    else { const c = nearIdx(xs, s.p); if (Math.abs(xs[c] - s.p) > 3) continue; for (let r = 0; r < nr; r++) { const o = Math.min(s.b, ys[r + 1]) - Math.max(s.a, ys[r]); if (o > (ys[r + 1] - ys[r]) * .5 && (!vb[r][c] || vb[r][c].w < s.w)) vb[r][c] = e; } }
  }
  /* conteúdo: linhas de texto, alinhamento, fonte e valor */
  const cells = new Set(); grid.forEach(r => r.forEach(c => c && cells.add(c)));
  for (const c of cells) if (c.box.runs && c.box.runs.length) fillCell(c, xs, ys, c.box.off, opt);
  /* na dúvida entre centro e esquerda, vale o que a coluna faz */
  const cg = new Map(); for (const c of cells) if (c.lines && !c.rot && !c.box.free) { const k = c.c0 + ':' + c.c1; (cg.get(k) || cg.set(k, []).get(k)).push(c); }
  for (const l of cg.values()) for (const c of l) if (!c.fix && c.al === 'center' && (c.wide || c.lines.length > 1)) { const o = l.filter(q => q !== c && !q.wide && q.al !== 'center'), L2 = o.filter(q => q.al === 'left' && Math.abs(q.ml - c.ml) < 1.6).length, R2 = o.filter(q => q.al === 'right' && Math.abs(q.mr - c.mr) < 1.6).length; if (L2 > o.length / 2) c.al = 'left'; else if (R2 > o.length / 2) c.al = 'right'; }
  for (const c of cells) if (c.lines && !c.rot && !c.box.free) { const g = c.al === 'left' ? c.ml : c.al === 'right' ? c.mr : 0; if (g > 4.5) c.ind = clamp(Math.round((g - 1.5) / 7), 1, 15); }
  /* coluna de códigos (010, 020… 100): se um começa com zero, todos ficam como texto */
  const byCol = new Map(); for (const c of cells) if (c.text && /^\d+$/.test(c.text)) (byCol.get(c.c0) || byCol.set(c.c0, []).get(c.c0)).push(c);
  for (const l of byCol.values()) if (l.some(c => c.text.length > 1 && c.text[0] === '0')) l.forEach(c => { delete c.val; });
  /* tira linhas e colunas vazias do começo e do fim */
  const live = (r, c) => (grid[r][c] && grid[r][c].lines) || bg[r][c] || hb[r][c] || hb[r + 1][c] || vb[r][c] || vb[r][c + 1];
  let R1 = 0, C1 = 0; for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) if (live(r, c)) { R1 = Math.max(R1, r); C1 = Math.max(C1, c); }
  for (const i of images) { R1 = Math.max(R1, slotOf(ys, i.y1)); C1 = Math.max(C1, slotOf(xs, i.x1)); } for (const c of cells) if (c.lines) C1 = Math.max(C1, c.c1);
  return { name, xs: xs.slice(0, C1 + 2), ys: ys.slice(0, R1 + 2), nr: R1 + 1, nc: C1 + 1, grid, bg, hb, vb, cells: [...cells].filter(c => c.lines), images, W, H: layouts[0].P.H, pages: layouts.length };
}
function fillCell(cell, xs, ys, off, opt) {
  const b = cell.box, x0 = xs[cell.c0], x1 = xs[cell.c1 + 1], y0 = ys[cell.r0] - off, y1 = ys[cell.r1 + 1] - off, vert = b.runs.find(r => r.v);
  const lines = [];
  if (vert) { b.runs.filter(r => r.v).sort((p, q) => (vert.v < 0 ? p.x - q.x : q.x - p.x)).forEach(r => lines.push({ y: r.y, x0: r.x0, x1: r.x1, ch: r.ch, s: r.s })); b.runs.filter(r => !r.v).forEach(r => lines.push({ y: r.y, x0: r.x0, x1: r.x1, ch: r.ch, s: r.s })); cell.rot = vert.v < 0 ? 90 : 180; }
  else for (const r of b.runs.slice().sort((p, q) => p.y - q.y || p.x0 - q.x0)) {
    const L = lines.find(q => Math.abs(q.y - r.y) < Math.min(q.s, r.s) * .5);
    if (L) { const first = r.x0 < L.x0; const gap = { ...r.ch[0], u: ' '.repeat(clamp(Math.round((first ? L.x0 - r.x1 : r.x0 - L.x1) / (r.s * .3)), 1, 40)), sp: true }; L.ch = first ? [...r.ch, gap, ...L.ch] : [...L.ch, gap, ...r.ch]; L.x0 = Math.min(L.x0, r.x0); L.x1 = Math.max(L.x1, r.x1); L.s = Math.max(L.s, r.s); }
    else lines.push({ y: r.y, x0: r.x0, x1: r.x1, ch: r.ch.slice(), s: r.s });
  }
  if (!vert) lines.sort((p, q) => p.y - q.y);
  cell.lines = lines; cell.text = lines.map(l => l.ch.map(c => c.u).join('').trim()).join('\n');
  /* alinhamento medido pela folga dos dois lados */
  const l = lines.map(q => q.x0 - x0), r = lines.map(q => x1 - q.x1), ml = Math.min(...l), mr = Math.min(...r), s = lines[0].s, sp = a => Math.max(...a) - Math.min(...a);
  if (b.al) { cell.al = b.al; cell.fix = true; }
  else if (vert) cell.al = 'center';
  else if (b.free) cell.al = 'left';
  else if (lines.length > 1 && sp(l) > 1.5 && lines.every((q, i) => Math.abs(l[i] - r[i]) < Math.max(3, s * .5))) cell.al = 'center';
  else if (lines.length > 1 && sp(l) < 1) cell.al = 'left'; else if (lines.length > 1 && sp(r) < 1) cell.al = 'right';
  else if (Math.abs(ml - mr) < Math.max(1.6, (x1 - x0) * .035) && ml > 2.6) cell.al = 'center';
  else cell.al = mr < ml && mr < s * 1.4 ? 'right' : 'left';
  cell.ml = ml; cell.mr = mr; cell.wide = lines.length === 1 && (x1 - x0 - ml - mr) > (x1 - x0) * .6;
  if (vert) cell.va = 'center';
  else { const t = lines[0].y - lines[0].s * .92 - y0, d = y1 - lines[lines.length - 1].y - lines[lines.length - 1].s * .24; cell.va = Math.abs(t - d) < Math.max(2.4, (y1 - y0) * .12) ? 'center' : t < d ? 'top' : 'bottom'; }
  cell.tight = !vert && Math.max(...lines.map(q => q.x1 - q.x0)) > (x1 - x0) - 5.5;
  if (opt.values && lines.length === 1 && !vert) { const v = parseValue(cell.text, opt.loc); if (v) cell.val = v; }
}

/* ===== Arquivo .xlsx ===== */
const xesc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
const colName = n => { let s = ''; n++; while (n) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; };
const argb = c => 'FF' + c.slice(1).toUpperCase();
function writeXlsx(sheets2, meta = {}) {
  const reg = first => { const m = new Map(), l = []; const f = k => { if (!m.has(k)) { m.set(k, l.length); l.push(k); } return m.get(k); }; (first || []).forEach(f); return { f, l }; };
  const fonts = reg(['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>']), fls = reg(['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']), brd = reg(['<border><left/><right/><top/><bottom/><diagonal/></border>']), nf = new Map(), xfs = reg(['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']);
  const fc = new Map(), fontOf = f => { if (!fc.has(f)) fc.set(f, excelFont(f)); return fc.get(f); };
  const fprops = (c, tag) => { const f = fontOf(c.f), sz = Math.max(1, Math.round(c.s * 2) / 2); return `${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}<sz val="${sz}"/><color rgb="${argb(c.c)}"/><${tag} val="${f.name}"/><family val="2"/>`; };
  const numId = f => { if (f === 'General') return 0; if (!nf.has(f)) nf.set(f, 164 + nf.size); return nf.get(f); };
  const side = (t, e) => { if (!e) return `<${t}/>`; const st = e.d ? 'dashed' : e.w < .3 ? 'hair' : e.w < 1.15 ? 'thin' : e.w < 2.1 ? 'medium' : 'thick'; return `<${t} style="${st}"><color rgb="${argb(e.c)}"/></${t}>`; };
  const files = {}, media = [], ct = [], used = new Set(), enc = s => fflate.strToU8(s);
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NSM = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const names = sheets2.map((s, i) => { let n = (s.name || 'Planilha ' + (i + 1)).replace(/[\\\/?*\[\]:']/g, ' ').trim().slice(0, 28) || 'Planilha'; let k = n, j = 2; while (used.has(k.toLowerCase())) k = n.slice(0, 25) + ' ' + j++; used.add(k.toLowerCase()); return k; });
  sheets2.forEach((s, si) => {
    const rows = [];
    for (let r = 0; r < s.nr; r++) {
      const cs = [];
      for (let c = 0; c < s.nc; c++) {
        const q = s.grid[r][c], head = q && q.lines && q.r0 === r && q.c0 === c, fill = s.bg[r][c];
        /* dentro de uma mesclagem só valem as bordas de fora */
        const inn = q && (q.r1 > q.r0 || q.c1 > q.c0), L = !inn || q.c0 === c ? s.vb[r][c] : null, R = !inn || q.c1 === c ? s.vb[r][c + 1] : null, T = !inn || q.r0 === r ? s.hb[r][c] : null, B = !inn || q.r1 === r ? s.hb[r + 1][c] : null;
        const bi = L || R || T || B ? brd.f(`<border>${side('left', L)}${side('right', R)}${side('top', T)}${side('bottom', B)}<diagonal/></border>`) : 0, fi = fill ? fls.f(`<fill><patternFill patternType="solid"><fgColor rgb="${argb(fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
        if (!head && !bi && !fi) continue; const ref = colName(c) + (r + 1);
        if (!head) { const x = xfs.f(`<xf numFmtId="0" fontId="0" fillId="${fi}" borderId="${bi}" xfId="0"${fi ? ' applyFill="1"' : ''}${bi ? ' applyBorder="1"' : ''}/>`); cs.push(`<c r="${ref}" s="${x}"/>`); continue; }
        const all = q.lines.flatMap(l => l.ch.filter(k => !k.sp)), key = k => fprops(k, 'name'), cnt = new Map(); all.forEach(k => { const z = key(k); cnt.set(z, (cnt.get(z) || 0) + 1); });
        const main = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0], fo = fonts.f(`<font>${main}</font>`), multi = q.lines.length > 1;
        const al = `<alignment horizontal="${q.al}" vertical="${q.va}"${multi ? ' wrapText="1"' : q.tight && !q.box.free ? ' shrinkToFit="1"' : ''}${q.ind ? ` indent="${q.ind}"` : ''}${q.rot ? ` textRotation="${q.rot}"` : ''}/>`;
        const x = xfs.f(`<xf numFmtId="${q.val ? numId(q.val.f) : 0}" fontId="${fo}" fillId="${fi}" borderId="${bi}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${al}</xf>`);
        if (q.val) { cs.push(`<c r="${ref}" s="${x}"><v>${q.val.v}</v></c>`); continue; }
        if (cnt.size === 1) { cs.push(`<c r="${ref}" s="${x}" t="inlineStr"><is><t xml:space="preserve">${xesc(q.text)}</t></is></c>`); continue; }
        /* mais de uma fonte ou cor na mesma célula */
        let parts = [], last = null; q.lines.forEach((l, i) => { if (i && last) last.t += '\n'; l.ch.forEach(k => { const z = k.sp && last ? last.k : fprops(k, 'rFont'); if (last && last.k === z) last.t += k.u; else parts.push(last = { k: z, t: k.u }); }); });
        cs.push(`<c r="${ref}" s="${x}" t="inlineStr"><is>${parts.map(p => `<r><rPr>${p.k}</rPr><t xml:space="preserve">${xesc(p.t)}</t></r>`).join('')}</is></c>`);
      }
      rows.push(`<row r="${r + 1}" ht="${(s.ys[r + 1] - s.ys[r]).toFixed(2)}" customHeight="1">${cs.join('')}</row>`);
    }
    /* largura: o Excel mede em caracteres de 7 px (fonte padrão Calibri 11) */
    const cols = []; for (let c = 0; c < s.nc; c++) { const px = (s.xs[c + 1] - s.xs[c]) * 96 / 72; cols.push(`<col min="${c + 1}" max="${c + 1}" width="${Math.max(.1, px / 7).toFixed(3)}" customWidth="1"/>`); }
    const mg = [...new Set(s.grid.slice(0, s.nr).flatMap(r => r.slice(0, s.nc)).filter(q => q && (q.r1 > q.r0 || q.c1 > q.c0)))].map(q => `<mergeCell ref="${colName(q.c0)}${q.r0 + 1}:${colName(Math.min(q.c1, s.nc - 1))}${Math.min(q.r1, s.nr - 1) + 1}"/>`).filter(m => { const [a, b] = m.match(/"(.*)"/)[1].split(':'); return a !== b; });
    const land = s.W > s.H, sm = Math.min(s.W, s.H), paper = Math.abs(sm - 842) < 12 ? 8 : Math.abs(sm - 612) < 8 ? 1 : 9, pw = paper === 8 ? [842, 1191] : paper === 1 ? [612, 792] : [595, 842];
    const imgs = (s.pics || []).filter(p => p.bytes); let brk = ''; if (s.pages > 1) { const b = []; for (let p = 1; p < s.pages; p++) { const r = nearIdx(s.ys, p * s.H); if (r > 0 && r < s.nr) b.push(`<brk id="${r}" max="16383" man="1"/>`); } if (b.length) brk = `<rowBreaks count="${b.length}" manualBreakCount="${b.length}">${b.join('')}</rowBreaks>`; }
    files[`xl/worksheets/sheet${si + 1}.xml`] = enc(H + `<worksheet ${NSM}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colName(s.nc - 1)}${s.nr}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"${si ? '' : ' tabSelected="1"'}/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols.join('')}</cols><sheetData>${rows.join('')}</sheetData>${mg.length ? `<mergeCells count="${mg.length}">${mg.join('')}</mergeCells>` : ''}<pageMargins left="0" right="0" top="0" bottom="0" header="0" footer="0"/><pageSetup paperSize="${paper}" orientation="${land ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="${s.pages}"/>${brk}${imgs.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`);
    ct.push(`<Override PartName="/xl/worksheets/sheet${si + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    if (imgs.length) {
      const rel = [], an = imgs.map((p, i) => { media.push(p); const n = media.length; files[`xl/media/image${n}.png`] = p.bytes; rel.push(`<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${n}.png"/>`);
        const c = slotOf(s.xs, p.x0), r = slotOf(s.ys, p.y0), E = v => Math.max(0, Math.round(v * 12700));
        return `<xdr:oneCellAnchor><xdr:from><xdr:col>${c}</xdr:col><xdr:colOff>${E(p.x0 - s.xs[c])}</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>${E(p.y0 - s.ys[r])}</xdr:rowOff></xdr:from><xdr:ext cx="${E(p.x1 - p.x0)}" cy="${E(p.y1 - p.y0)}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="Imagem ${i + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`; });
      files[`xl/drawings/drawing${si + 1}.xml`] = enc(H + `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${an.join('')}</xdr:wsDr>`);
      files[`xl/drawings/_rels/drawing${si + 1}.xml.rels`] = enc(H + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel.join('')}</Relationships>`);
      files[`xl/worksheets/_rels/sheet${si + 1}.xml.rels`] = enc(H + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${si + 1}.xml"/></Relationships>`);
      ct.push(`<Override PartName="/xl/drawings/drawing${si + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
    }
  });
  files['xl/styles.xml'] = enc(H + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${nf.size ? `<numFmts count="${nf.size}">${[...nf].map(([f, i]) => `<numFmt numFmtId="${i}" formatCode="${xesc(f)}"/>`).join('')}</numFmts>` : ''}<fonts count="${fonts.l.length}">${fonts.l.join('')}</fonts><fills count="${fls.l.length}">${fls.l.join('')}</fills><borders count="${brd.l.length}">${brd.l.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.l.length}">${xfs.l.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  files['xl/workbook.xml'] = enc(H + `<workbook ${NSM}><sheets>${names.map((n, i) => `<sheet name="${xesc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = enc(H + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((n, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  files['_rels/.rels'] = enc(H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  files['[Content_Types].xml'] = enc(H + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ct.join('')}</Types>`);
  return fflate.zipSync(files, { level: 6 });
}

/** Recorta as imagens da página a partir de um desenho em alta. */
async function pagePictures(page, P) {
  const area = P.W * P.H, list = P.images.filter(i => (i.x1 - i.x0) * (i.y1 - i.y0) < area * .6).slice(0, 40); if (!list.length) return [];
  const k = Math.min(2.5, 4000 / Math.max(P.W, P.H)), cv = document.createElement('canvas'); cv.width = Math.ceil(P.W * k); cv.height = Math.ceil(P.H * k); const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: c, viewport: page.getViewport({ scale: k, rotation: P.rotation }) }).promise; const out = [];
  for (const i of list) { const q = document.createElement('canvas'); q.width = Math.max(1, Math.round((i.x1 - i.x0) * k)); q.height = Math.max(1, Math.round((i.y1 - i.y0) * k)); q.getContext('2d').drawImage(cv, i.x0 * k, i.y0 * k, q.width, q.height, 0, 0, q.width, q.height); const b = await new Promise(r => q.toBlob(r, 'image/png')); out.push({ ...i, bytes: new Uint8Array(await b.arrayBuffer()) }); }
  cv.width = 1; return out;
}
/** doc: documento do pdf.js. opt: {idx, mode:'pages'|'one', values, onPage} */
async function pdfToSheets(doc, opt) {
  const lay = [], idx = opt.idx || [...Array(doc.numPages).keys()]; let scanned = 0, n = 0;
  for (const i of idx) {
    opt.onPage && opt.onPage(++n, idx.length); const page = await doc.getPage(i + 1), P = await readPage(page); P.no = i + 1;
    if (P.chars.filter(c => !c.sp && c.vis).length < 4 && P.images.some(q => (q.x1 - q.x0) * (q.y1 - q.y0) > P.W * P.H * .3)) scanned++;
    P.pics = await pagePictures(page, P); lay.push(layoutPage(P)); await new Promise(r => setTimeout(r));
  }
  const loc = guessLocale(lay.flatMap(l => l.boxes.flatMap(b => (b.runs || []).map(r => r.text)))), o = { ...opt, loc };
  const list = opt.mode === 'one' && lay.length > 1 ? [buildSheet(lay, 'PDF', o)] : lay.map(l => buildSheet([l], 'Página ' + l.P.no, o));
  list.forEach((s, i) => { const ls = opt.mode === 'one' && lay.length > 1 ? lay : [lay[i]]; let off = 0; s.pics = []; ls.forEach(l => { l.P.pics.forEach(p => s.pics.push({ ...p, y0: p.y0 + off, y1: p.y1 + off })); off += l.P.H; }); });
  return { sheets: list, scanned, pages: idx.length };
}
