'use strict';
/* ===== Tela Configurações ===== */
const DEV = { name: 'Willian R Rocha', mail: 'willian.wrr1@gmail.com' };

const MIN_WEBVIEW = 89;   // menor versão testada; a mesma de capacitor.config.json

function openMail() {
  const url = 'mailto:' + DEV.mail + '?subject=' + encodeURIComponent('NextPDF'), np = updNP();
  if (updNative() && np && np.openUrl) np.openUrl({ url }).catch(() => toast('Nenhum app de e-mail encontrado. Endereço: ' + DEV.mail, 5000));
  else window.open(url, '_blank');
}
function openSettings() {
  openSheet('Configurações', b => {
    b.classList.add('cfg');
    const set = (k, v, after) => { CFG[k] = v; saveCfg(); after && after(v); };
    const card = (title, ...rows) => b.append(h('h3', {}, title), h('div', { class: 'cfg-card' }, ...rows));
    const row = (icon, label, small, ctl, tag = 'label') => h(tag, { class: 'cfg-r' }, ic(icon), h('span', { class: 'cfg-t' }, label, small ? h('small', {}, small) : null), ctl);
    const sel = (icon, label, small, k, opts, after) => { const s = h('select', {}, ...opts.map(([v, t]) => h('option', { value: v }, t))); s.value = String(CFG[k]); s.onchange = () => set(k, typeof CFG_DEF[k] === 'number' ? +s.value : s.value, after); return row(icon, label, small, s); };
    const tog = (icon, label, small, k, after) => { const c = h('input', { type: 'checkbox', class: 'sw-i', role: 'switch' }); c.checked = !!CFG[k]; c.onchange = () => set(k, c.checked, after); return row(icon, label, small, c); };
    const go = (icon, label, small, fn, cls = '') => h('button', { class: 'cfg-r ' + cls, onclick: fn }, ic(icon), h('span', { class: 'cfg-t' }, label, small ? h('small', {}, small) : null), ic('chevron-right'));
    const txt = (icon, label, small, k, ph) => { const i = h('input', { type: 'text', placeholder: ph || '', maxlength: 60 }); i.value = CFG[k]; i.onchange = () => { set(k, k === 'suffix' ? safeName(i.value) : i.value.trim()); i.value = CFG[k]; }; return row(icon, label, small, i); };

    /* Update */
    const upd = go('download-cloud', 'Update', 'Verificar versão nova', openUpdate, 'upd-row'); upd.insertBefore(h('span', { class: 'ubadge inl' }, '!'), upd.lastChild);
    card('Atualização', upd);

    card('Ao abrir o app',
      sel('app-window', 'Começar em', 'O último arquivo volta na página em que você parou', 'start', [['home', 'Tela inicial'], ['last', 'Último arquivo'], ['tabs', 'Todas as abas']], () => { schedulePersist(0); }),
      tog('sparkles', 'Animação de abertura', null, 'splash'));

    const th = h('select', {}, ...[['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Escuro']].map(([v, t]) => h('option', { value: v }, t))); th.value = S.theme;
    th.onchange = () => { S.theme = th.value; applyTheme(); try { localStorage.setItem('pdfpro.theme', S.theme); } catch (e) { } };
    card('Leitura',
      row('sun-moon', 'Tema', 'Automático segue o Android', th),
      sel('scan', 'Zoom ao abrir', null, 'zoom', [['width', 'Largura da tela'], ['page', 'Página inteira'], ['100', 'Tamanho real']]),
      tog('moon', 'Leitura noturna', 'Inverte as cores das páginas', 'night', v => { S.night = v; applyToolClass(); if (S.pages.length) renderToolbar(); }),
      tog('monitor-smartphone', 'Manter a tela ligada', 'Enquanto houver um PDF à vista', 'awake', applyAwake));

    card('Edição',
      tog('magnet', 'Guias de alinhamento', 'Encaixa no centro, nas bordas e nos outros itens', 'snap'),
      sel('ruler', 'Unidade de medida', null, 'unit', [['mm', 'Milímetros'], ['cm', 'Centímetros'], ['pt', 'Pontos']], () => renderPrecise()),
      tog('text-select', 'Marcar textos editáveis', 'Contorna os trechos ao usar Editar texto', 'outline', applyToolClass),
      sel('type', 'Fonte do texto novo', null, 'font', [['Helvetica', 'Sans (Helvetica)'], ['Times', 'Serifa (Times)'], ['Courier', 'Mono (Courier)']]),
      sel('a-large-small', 'Tamanho do texto novo', null, 'fs', [8, 9, 10, 11, 12, 14, 16, 18, 20, 24].map(v => [v, v + ' pt']), v => { S.fs = v; if (CFG.tools) { CFG.tools.fs = v; saveCfg(); } }),
      tog('palette', 'Lembrar cor e espessura', 'Usa a última escolha nas ferramentas', 'remember'));

    card('Salvar',
      sel('save', 'Ao salvar', null, 'save', [['ask', 'Perguntar'], ['device', 'Salvar no aparelho'], ['share', 'Compartilhar']]),
      txt('file-pen-line', 'Final do nome', 'Acrescentado ao nome do arquivo salvo', 'suffix', 'sem final'),
      txt('user-pen', 'Autor padrão', 'Gravado quando o PDF não tem autor', 'author', 'opcional'),
      tog('shield-check', 'Remover o conteúdo coberto', 'Páginas com área apagada ou texto editado são salvas como imagem: o que estava embaixo some do arquivo, mas a página deixa de ter texto selecionável', 'redact'));

    const use = go('database', 'Limpar recentes', 'Calculando espaço…', async () => {
      if (!(await confirmBox('Limpar recentes', 'As cópias guardadas dos PDFs fechados serão apagadas do aparelho, com as alterações que não foram salvas. Os arquivos originais e as abas abertas não mudam.', 'Limpar'))) return;
      await clearRecents(); usage(); toast('Recentes limpos.'); });
    const usage = async () => { const n = await storeUsage(); $('small', use).textContent = 'Cópias no app: ' + (n < 104858 ? Math.ceil(n / 1024) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB'); }; usage();
    card('Arquivos e privacidade',
      tog('history', 'Guardar arquivos recentes', 'Cópia só no aparelho; também recupera alterações não salvas', 'recents', async v => { if (!v) { await clearRecents(); usage(); } else schedulePersist(0); renderRecents(); }), use,
      go('signature', 'Apagar assinaturas e carimbos', 'Remove os que você guardou no app', async () => { if (!(await confirmBox('Apagar assinaturas e carimbos', 'As assinaturas, rubricas e carimbos guardados serão apagados. Os que já estão nos documentos continuam.', 'Apagar'))) return; localStorage.removeItem(SIGN_KEY); localStorage.removeItem(STAMP_KEY); toast('Assinaturas e carimbos apagados.'); }),
      go('rotate-ccw', 'Restaurar configurações padrão', null, async () => { if (!(await confirmBox('Restaurar padrão', 'As opções desta tela voltam ao padrão. Documentos, recentes e assinaturas não mudam.', 'Restaurar'))) return;
        Object.assign(CFG, CFG_DEF); saveCfg(); S.night = false; S.fs = CFG.fs; S.theme = 'auto'; localStorage.removeItem('pdfpro.theme'); applyTheme(); applyToolClass(); applyAwake(); sheets[sheets.length - 1].close(); openSettings(); }));

    /* Sobre */
    const info = h('dl', { class: 'cfg-dl' }), line = (k, v) => info.append(h('dt', {}, k), h('dd', {}, v)), top = NEXTPDF_VERSIONS[0];
    line('Aplicativo', 'NextPDF');
    updInstalled().then(i => {
      line('Versão', i.versionName); line('Última atualização', top.v + ', de ' + (i.buildDate || top.date));
      line('Atualizado em', i.updated ? updFmtDate(i.updated) : 'só no app instalado');
      if (i.installed) line('Instalado em', updFmtDate(i.installed));
      line('Compatível com', 'Android 5.1 ou superior, com WebView ' + MIN_WEBVIEW + ' ou mais novo');
      const wv = (/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1]; if (wv && i.native) line('WebView deste aparelho', wv + (+wv >= MIN_WEBVIEW ? ' (compatível)' : ' (atualize na Play Store)')); line('Desenvolvedor', DEV.name); line('Contato', DEV.mail);
    });
    b.append(h('h3', {}, 'Sobre o aplicativo'), h('div', { class: 'cfg-card' }, h('div', { class: 'cfg-in' }, info, h('button', { class: 'btn block', onclick: openMail }, ic('mail'), 'Enviar e-mail')),
      h('details', { class: 'cfg-in' }, h('summary', {}, 'Novidades das versões'), ...NEXTPDF_VERSIONS.map(v => h('div', { class: 'cfg-v' }, h('b', {}, v.v + ' · ' + v.date), h('ul', {}, v.notes.map(n => h('li', {}, n)))))),
      h('details', { class: 'cfg-in' }, h('summary', {}, 'Proteção de dados'), h('p', {}, 'Os PDFs são processados no aparelho e o app não coleta dados pessoais. A internet é usada só para consultar e baixar atualizações no GitHub. Os recentes, as assinaturas e os carimbos ficam na área privada do app e somem se ele for desinstalado.'),
        h('p', {}, 'Fontes Liberation, Carlito, Caladea, Inter e manuscritas: SIL OFL 1.1. DejaVu Sans: licença Bitstream Vera. qpdf, pdf.js, SSF e docx-preview (com ajuste na quebra de seções): Apache 2.0. pdf-lib, fontkit, JSZip e fflate: MIT. Lucide: ISC.'))));
  }, { full: true });
}
