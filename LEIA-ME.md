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
