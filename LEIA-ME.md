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
No Android, "Salvar" grava o arquivo em cache e abre o menu de compartilhar (Salvar em Arquivos, Drive, WhatsApp, e-mail…).

Applicationid `com.willian.nextpdf` · versionCode = minutos desde 1970 · versionName `1.0.<execução>`

## Update pelo GitHub (a partir da 1.1.0)
- A versão vem de **uma única fonte**: o primeiro item de `www/js/version.js`. Para lançar: edite esse arquivo (nova versão no topo, com as novidades) e envie ao GitHub.
- O workflow (`tools/stamp_build.py`) gera `versionCode` = minutos desde 1970 (sempre cresce), a tag `v<versão>-<versionCode>` e a Release com `NextPDF.apk` e as novidades.
- No app: **Update** na tela inicial e em Mais. O repositório precisa ser **público** para o app ler a Release sem login.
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
