'use strict';
/* ===== Update via GitHub Releases ===== */
const UPD_REPO = 'willianwrr1-oss/NextPDF';
const UPD_API = 'https://api.github.com/repos/' + UPD_REPO + '/releases/latest';
const UPD_KEY = 'nextpdf.upd';
const UPD_DEF = { last: 0, found: null, ignored: 0, freq: 'manual', time: '09:00', lastAuto: 0, err: '' };
const UPD = { cfg: updLoad(), info: null, busy: false, sim: false };

function updLoad() { try { return Object.assign({}, UPD_DEF, JSON.parse(localStorage.getItem(UPD_KEY) || '{}')); } catch (e) { return Object.assign({}, UPD_DEF); } }
function updSave() { try { localStorage.setItem(UPD_KEY, JSON.stringify(UPD.cfg)); } catch (e) { } }
const updNative = () => !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const updNP = () => (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.NextPdf) || null;

async function updInstalled() {
  if (UPD.info) return UPD.info;
  const top = (window.NEXTPDF_VERSIONS || [{ v: '0' }])[0].v;
  let info = { versionName: top, versionCode: 0, native: false };
  const np = updNP();
  if (updNative() && np && np.getInfo) {
    try { const r = await np.getInfo(); info = { versionName: r.versionName, versionCode: +r.versionCode, native: true, installed: +r.firstInstallTime || 0, updated: +r.lastUpdateTime || 0 }; } catch (e) { }
  } else {
    try { const r = await fetch('build-info.json', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); info.versionName = j.versionName; info.versionCode = +j.versionCode; } } catch (e) { }
  }
  if (!info.buildDate) try { const r = await fetch('build-info.json', { cache: 'no-store' }); if (r.ok) info.buildDate = (await r.json()).buildDate; } catch (e) { }
  return (UPD.info = info);
}
function updNew() { const f = UPD.cfg.found; return !!(f && UPD.info && f.vc > UPD.info.versionCode); }
function updBadge() {
  const on = updNew() && UPD.cfg.ignored !== UPD.cfg.found.vc;
  document.body.classList.toggle('has-upd', on);
}
function updCleanBody(b) { return String(b || '').replace(/^\s*versionCode:\s*\d+\s*$/gim, '').replace(/^#+\s.*\n?/, '').trim(); }
function updFmtDate(v) { if (!v) return ''; const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
function updFmtSize(n) { return n ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : ''; }

async function updCheck() {
  if (UPD.busy) return { ok: false, error: 'Verificação em andamento.' };
  UPD.busy = true; UPD.sim = false;
  try {
    await updInstalled();
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
    let r;
    try { r = await fetch(UPD_API, { headers: { Accept: 'application/vnd.github+json' }, signal: ctl.signal, cache: 'no-store' }); } finally { clearTimeout(to); }
    if (r.status === 404) throw new Error('Nenhuma Release encontrada (404). Confirme se o repositório é público e se já existe uma Release.');
    if (r.status === 403 || r.status === 429) throw new Error('O GitHub limitou as consultas (' + r.status + '). Tente de novo em alguns minutos.');
    if (!r.ok) throw new Error('Resposta inesperada do GitHub (' + r.status + ').');
    const j = await r.json();
    const m = /^v?(.+)-(\d+)$/.exec(j.tag_name || '');
    if (!m) throw new Error('Tag da Release fora do formato esperado: ' + (j.tag_name || 'vazia') + '.');
    const a = (j.assets || []).find(x => /\.apk$/i.test(x.name));
    UPD.cfg.found = { tag: j.tag_name, name: m[1], vc: +m[2], date: j.published_at, size: a ? a.size : 0, url: a ? a.browser_download_url : '', body: j.body || '' };
    UPD.cfg.last = Date.now(); UPD.cfg.err = ''; updSave();
    return { ok: true };
  } catch (e) {
    const msg = e.name === 'AbortError' ? 'Tempo esgotado ao falar com o GitHub.' : (e instanceof TypeError ? 'Sem conexão com a internet.' : e.message);
    UPD.cfg.err = msg; updSave();
    return { ok: false, error: msg };
  } finally { UPD.busy = false; updBadge(); }
}

/* busca automática */
function updDue() {
  const c = UPD.cfg, now = Date.now(), [hh, mm] = (c.time || '09:00').split(':').map(Number);
  if (c.freq === 'open') return now - c.lastAuto > 60000;
  const slot = new Date(); slot.setHours(hh || 0, mm || 0, 0, 0); if (slot.getTime() > now) slot.setDate(slot.getDate() - 1);
  if (c.freq === 'daily') return c.lastAuto < slot.getTime();
  if (c.freq === 'weekly') return !c.lastAuto || (now - c.lastAuto >= 7 * 864e5 && c.lastAuto < slot.getTime());
  return false;
}
async function updAuto() {
  if (UPD.cfg.freq === 'manual' || !updDue()) return;
  UPD.cfg.lastAuto = Date.now(); updSave();
  await updCheck();
}

function updOpenLink(url) {
  const np = updNP();
  if (updNative() && np && np.openUrl) np.openUrl({ url }).catch(() => { });
  else window.open(url, '_blank');
}

/* página Update */
function openUpdate() {
  openSheet('Update', (body, close, api) => {
    let prog = null, msg = null;
    const render = async () => {
      const info = await updInstalled(); const c = UPD.cfg, f = c.found;
      body.textContent = '';
      body.append(h('div', { class: 'upd-card' },
        h('div', { class: 'upd-l' }, h('small', {}, 'Versão instalada'), h('b', {}, info.versionName),
          h('small', {}, 'Última verificação: ' + (c.last ? updFmtDate(c.last) : 'nunca'))),
        h('button', { class: 'btn', id: 'updChk', onclick: async ev => { const b = ev.currentTarget; b.disabled = true; b.textContent = 'Verificando…'; msg = null; const r = await updCheck(); if (!r.ok) msg = r.error; render(); } }, ic('refresh-cw'), 'Verificar agora')));
      if (c.err && !prog) body.append(h('div', { class: 'upd-err' }, ic('wifi-off'), c.err));
      if (f && updNew()) {
        const ign = c.ignored === f.vc, notes = updCleanBody(f.body);
        const card = h('div', { class: 'upd-card new' },
          h('div', { class: 'upd-h' }, h('b', {}, 'Nova versão ' + f.name), h('small', {}, [updFmtDate(f.date), updFmtSize(f.size)].filter(Boolean).join(' · '))));
        if (notes) card.append(h('div', { class: 'upd-notes' }, ...notes.split('\n').map(l => h('p', {}, l.replace(/^\s*[-*]\s*/, '• ')))));
        if (prog) {
          const bar = h('i', { style: { width: prog.pct + '%' } });
          card.append(h('div', { class: 'upd-prog' }, h('div', { class: 'bar' + (prog.pct < 0 ? ' ind' : '') }, bar), h('small', {}, prog.txt)));
        } else {
          const btns = h('div', { class: 'upd-btns' });
          btns.append(h('button', { class: 'btn primary', onclick: () => updInstall(f, st => { prog = st; if (st && st.done) { } render(); }, m => { msg = m; render(); }) }, ic('download'), 'Atualizar agora'));
          if (ign) btns.append(h('button', { class: 'btn', onclick: () => { UPD.cfg.ignored = 0; updSave(); updBadge(); render(); } }, 'Voltar a avisar'));
          else btns.append(h('button', { class: 'btn', onclick: close }, 'Agora não'), h('button', { class: 'btn', onclick: () => { UPD.cfg.ignored = f.vc; updSave(); updBadge(); render(); } }, 'Ignorar esta versão'));
          card.append(btns);
        }
        if (msg && msg.text) { card.append(h('div', { class: 'upd-err' }, ic('triangle-alert'), msg.text)); if (msg.browser) card.append(h('button', { class: 'btn block', onclick: () => updOpenLink(f.url) }, ic('external-link'), 'Baixar pelo navegador')); }
        card.append(h('p', { class: 'hint' }, 'Nada é baixado nem instalado sem você tocar em “Atualizar agora”. O Android sempre pede uma confirmação final. Se o app instalado for anterior à versão 1.1.1, a primeira atualização precisa ser feita manualmente (APK baixado pelo navegador). Se você usa o app também na Pasta Segura, ele é uma cópia separada: atualize nas duas.'));
        body.append(card);
      } else if (f && c.last) {
        body.append(h('div', { class: 'upd-ok' }, ic('circle-check'), 'Você está na versão mais recente.'));
      }
      /* busca automática */
      const sel = h('select', {}, ...[['manual', 'Só quando eu pedir'], ['open', 'Sempre que abrir o app'], ['daily', 'Uma vez por dia'], ['weekly', 'Uma vez por semana']].map(([v, t]) => { const o = h('option', { value: v }, t); if (c.freq === v) o.selected = true; return o; }));
      const time = h('input', { type: 'time', value: c.time });
      const tf = h('label', { class: 'fld' }, h('span', {}, 'Horário'), time); tf.hidden = !(c.freq === 'daily' || c.freq === 'weekly');
      sel.onchange = () => { c.freq = sel.value; tf.hidden = !(c.freq === 'daily' || c.freq === 'weekly'); updSave(); };
      time.onchange = () => { c.time = time.value || '09:00'; updSave(); };
      body.append(h('div', { class: 'upd-card col' }, h('b', {}, 'Busca automática'), h('label', { class: 'fld' }, h('span', {}, 'Frequência'), sel), tf,
        h('p', { class: 'hint' }, 'A busca programada acontece com o app aberto ou quando ele volta ao primeiro plano.')));
      if (!updNative()) body.append(h('button', { class: 'btn block', onclick: () => { UPD.cfg.found = { tag: 'v9.9.9-' + (info.versionCode + 1), name: '9.9.9', vc: info.versionCode + 1, date: new Date().toISOString(), size: 41943040, url: '', body: '- Exemplo de novidade 1\n- Exemplo de novidade 2' }; UPD.cfg.last = Date.now(); UPD.cfg.err = ''; UPD.sim = true; updBadge(); render(); } }, ic('flask-conical'), 'Simular nova versão'));
      refreshIcons();
    };
    render();
  }, { onclose: updBadge });
}

async function updInstall(f, setProg, setMsg) {
  const np = updNP();
  if (UPD.sim || !f.url) { setMsg({ text: UPD.sim ? 'Simulação: nenhum arquivo é baixado.' : 'A Release não tem arquivo .apk.', browser: false }); return; }
  if (!updNative()) { updOpenLink(f.url); return; }
  if (!np || !np.updateInstall) { setMsg({ text: 'Esta versão instalada é antiga e não tem o código de atualização em segundo plano. Instale o APK uma vez de forma manual (botão abaixo); depois as atualizações passam a ser dentro do app.', browser: true }); return; }
  let hdl = null;
  setProg({ pct: -1, txt: 'Iniciando download…' }); setMsg(null);
  try {
    if (np.addListener) hdl = await np.addListener('updateProgress', e => {
      const t = e.total > 0 ? e.total : f.size;
      const pct = t > 0 ? Math.min(100, Math.round(e.done * 100 / t)) : -1;
      setProg({ pct, txt: 'Baixando… ' + (e.done / 1048576).toFixed(1).replace('.', ',') + ' / ' + (t ? (t / 1048576).toFixed(1).replace('.', ',') : '?') + ' MB' });
    });
    const r = await np.updateInstall({ url: f.url });
    setProg(null);
    if (r && r.status === 'need_permission') setMsg({ text: 'Ative a permissão “Instalar apps desconhecidos” para o NextPDF na tela que abriu, volte ao app e toque em “Atualizar agora” de novo.', browser: false });
    else setMsg({ text: 'Instalador do Android aberto. Confirme a instalação para concluir.', browser: false });
  } catch (e) {
    setProg(null);
    const em = String((e && e.message) || e);
    setMsg({ text: /not implemented|does not have an implementation|UNIMPLEMENTED/i.test(em)
      ? 'Esta versão instalada é antiga e não tem o código de atualização em segundo plano. Instale o APK uma vez de forma manual; depois as atualizações passam a ser dentro do app.'
      : 'Falha no download interno: ' + em, browser: true });
  } finally { if (hdl && hdl.remove) hdl.remove(); }
}

function updInit() {
  /* apaga o APK baixado em atualização anterior (o Android não deixa apagar durante a instalação) */
  const np = updNP(); if (updNative() && np && np.updateCleanup) np.updateCleanup().catch(() => { });
  updInstalled().then(() => { updBadge(); setTimeout(updAuto, 1500); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') updAuto(); });
}
