# Van Escolar

Sistema de acompanhamento de van escolar em tempo real. Funciona no navegador e pode ser instalado no celular (PWA).

- **Dono da frota:** cadastra rotas, motoristas e alunos, e vê as vans ao vivo.
- **Motorista:** inicia a ida ou a volta, envia o GPS e marca embarcou/faltou/desembarcou.
- **Pais:** veem a van no mapa, o status do filho, recebem avisos e informam ausência.

Login sem senha: a pessoa recebe um código de 6 dígitos no e-mail. O perfil é descoberto pelo e-mail cadastrado pelo dono.

## Tecnologia
- React + Vite + TypeScript, PWA com `vite-plugin-pwa`
- Supabase (Postgres, Auth, Realtime) com RLS: cada pai só vê o próprio filho
- Mapa gratuito: OpenStreetMap (Leaflet) e busca de endereço via Nominatim

## Rodar localmente
```bash
npm install
npm run dev
```

## Configuração do Supabase (uma vez)
1. **Authentication → Email Templates → Magic Link**: inclua o código no e-mail, por exemplo:
   `<h2>Seu código de acesso</h2><p style="font-size:28px"><b>{{ .Token }}</b></p>`
2. **Authentication → URL Configuration**: em *Site URL* coloque o endereço publicado
   (ex.: `https://SEU-USUARIO.github.io/van-escolar/`) e adicione o mesmo em *Redirect URLs*.
3. O e-mail padrão do Supabase envia poucas mensagens por hora. Antes de usar com clientes, configure um
   SMTP próprio em **Authentication → SMTP Settings** (ex.: Resend, Brevo).

O banco está descrito em `supabase/migrations/`.

## Publicação (GitHub Pages)
Em **Settings → Pages → Build and deployment**, escolha **GitHub Actions**. Cada push na `main` publica o site.
