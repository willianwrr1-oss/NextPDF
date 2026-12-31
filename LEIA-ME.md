# NextPDF

Editor de PDF para Android (ver, assinar, editar texto, anotar, preencher formulários, organizar/inserir/mesclar páginas, marca d'água, numeração, carimbos).
App de HTML/JS puro dentro do Capacitor 6. Funciona offline (pdf.js, pdf-lib, ícones e fontes estão em `www/vendor`).

## Como gerar o APK
1. Crie um repositório **privado** no GitHub e envie **todo o conteúdo desta pasta**, incluindo a pasta oculta `.github`.
2. Aba **Actions → Gerar APK → Run workflow** (também roda a cada push em `main`).
3. Ao terminar, baixe `NextPDF.apk` em **Releases** (Assets). Não baixe "Source code".
4. No celular, permita instalar de fontes desconhecidas para o app que baixou o arquivo.

## Pastas
- `www/` o app (index.html, css, js, vendor)
- `resources/` ícone adaptativo, ícones legados e splash nativa (copiados para o projeto Android)
- `patch_android.py` roda após `cap add android`: ícones, splash, versão e assinatura
- `signing/nextpdf.jks` chave fixa de assinatura. **Guarde uma cópia fora do GitHub:** com outra chave o Android não atualiza o app por cima.
- `.github/workflows/apk.yml` o build

## Salvar PDFs
No Android, "Salvar" grava o arquivo em cache e pergunta entre salvar numa pasta do aparelho ou compartilhar (o padrão muda em Configurações).

Applicationid `com.willian.nextpdf` · versionCode = minutos desde 1970 · versionName `1.0.<execução>`

## Update pelo GitHub (a partir da 1.1.0)
- A versão vem de **uma única fonte**: o primeiro item de `www/js/version.js`. Para lançar: edite esse arquivo (nova versão no topo, com as novidades) e envie ao GitHub.
- O workflow (`tools/stamp_build.py`) gera `versionCode` = minutos desde 1970 (sempre cresce), a tag `v<versão>-<versionCode>` e a Release com `NextPDF.apk` e as novidades.
- No app: **Configurações → Update** (engrenagem no início ou menu Mais). O repositório precisa ser **público** para o app ler a Release sem login.
- A primeira instalação com este recurso é manual (APK baixado pelo navegador). Depois, o app baixa e abre o instalador sozinho.
- **Nunca troque** `signing/nextpdf.jks` nem o `applicationId`: o Android recusaria a atualização por cima.
- O resumo de cada execução do Actions mostra o SHA-256 da assinatura; compare entre builds se alguma atualização falhar.

### Revisão 1.1.1
- `updateInstall` agora recusa downloads simultâneos e apaga o APK se ele for inválido ou de outro pacote.
- `updateCleanup` roda toda vez que o app abre e esvazia `cache/update/` (o Android não deixa apagar durante a instalação).
- Como conferir após o build: Update → "Versão instalada", Atualizar agora, ver a barra, confirmar a instalação, abrir o app e conferir que `cache/update/` ficou vazia.
- A Pasta Segura é uma cópia separada do app: atualizar nas duas.

### 1.2.0: abrir PDFs de fora
- O app declara filtros para `application/pdf` (Abrir com e Compartilhar). O arquivo recebido é copiado para `cache/open/` e entregue ao visualizador.
- Para definir como leitor padrão: abra um PDF por um gerenciador de arquivos, escolha NextPDF e toque em Sempre. Para trocar um padrão existente: Configurações → Apps → leitor atual → Abrir por padrão → Limpar padrões.
- Atualizar por cima altera o manifesto; o Android costuma aplicar os novos filtros sem reinstalar do zero.

### 1.3.0: abas
- Vários PDFs abertos ao mesmo tempo, em abas na barra do topo. Qualquer PDF aberto com outro já aberto vira nova aba (inclusive os recebidos por Abrir com e Compartilhar).
- Limite de 8 abas. O ponto vermelho marca alterações não salvas. O botão ‹ volta ao início sem fechar as abas.

### 1.4.0: Configurações e edição precisa
- Arquivos novos: `www/js/settings.js` (tela), `www/js/store.js` (recentes e sessão, IndexedDB), `www/js/precise.js` (gestos, guias, painel Ajustar, edição do texto do PDF) e `www/vendor/fonts/liberation-*.woff2` (mesmas medidas das fontes do PDF; licença SIL OFL).
- `patch_android.py`: novos métodos `saveAs`, `keepAwake` e `exitApp`, evento `backButton`, datas de instalação em `getInfo` e a dependência `androidx.activity`.
- Dados do desenvolvedor: constante `DEV` no início de `www/js/settings.js`.
- Conferir no aparelho após o build: salvar numa pasta, botão voltar, "Atualizado em" na tela Sobre, manter a tela ligada e abrir no último arquivo.

### 1.4.1: compatibilidade
- Mínimo real: Android 5.1 (`minSdk 22` do Capacitor 6) com WebView 89 ou mais novo (`android.minWebViewVersion` em `capacitor.config.json` e `MIN_WEBVIEW` em `settings.js`).
- `www/vendor/pdf*.min.js` são da pasta `legacy/build` do pdfjs-dist 3.11.174. Ao trocar de versão, usar sempre a `legacy`.
- Em CSS, toda altura em `dvh` precisa vir depois da mesma altura em `vh`.

### 1.5.0: Ferramentas
- Arquivos novos: `www/js/tools.js` (tela e ferramentas), `www/js/xlsx.js` (PDF para Excel), `www/vendor/fflate.js` (ZIP, licença MIT), `www/vendor/qpdf.js` e `qpdf.wasm` (qpdf 12.2.0, licença Apache 2.0).
- O conversor para Excel não usa internet nem biblioteca pronta: lê linhas, fundos e letras do PDF e monta a grade com as mesmas medidas.
- Limites: PDF escaneado precisa de OCR (ainda não existe no app) e fórmulas não existem no PDF.

### 1.6.0: Word e Office
- Arquivos novos em `www/js`: `topdf.js` (grava o PDF, fontes, cores do tema, gráficos), `excel2pdf.js`, `ppt2pdf.js`, `word2pdf.js`, `pdf2word.js` e `convert.js` (telas).
- Arquivos novos em `www/vendor`: `docx-preview.min.js` 0.4.1 (Apache 2.0, com ajuste em `groupByPageBreaks`), `jszip.min.js` e `fontkit.js` (MIT), `ssf.js` (Apache 2.0) e `fonts/office` (Liberation, Carlito, Caladea e símbolos da DejaVu). Só carregam quando uma conversão é usada.
- Calibri sai com Carlito e Cambria com Caladea, que têm as mesmas larguras de letra. Outras fontes viram a mais próxima.
- `patch_android.py`: `setTextZoom(100)`, para o tamanho de letra do Android não mudar medidas.
- Limites: formatos antigos (.doc, .xls, .ppt), arquivos com senha, OCR, sombras e animações, fórmulas sem resultado gravado.

### 1.6.1: mais espaço na tela
- `#toolbar` fica por cima da página (dentro de `.vwrap`) e só abre pelo menu inferior: `showBar` em `www/js/main.js`.
- Lupa `#bSearch` no cabeçalho. Desfazer e refazer aparecem quando há algo para desfazer.
