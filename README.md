# Técnica Engenharia — Gestão de Obras

Sistema de gestão de obras: obras, cronograma, RDO com PDF, fotos, tarefas, orçamentos (PDF/WhatsApp/e-mail/aprovação), contratos, ordens de compra, financeiro, vistorias, laudos, materiais, fornecedores, equipe, agenda, documentos, relatórios, usuários e Portal do Cliente.

**Login:** nome de usuário **ou** e-mail (e-mail opcional). Senha provisória sempre com 6 números; recuperar senha por código de 6 números pelo WhatsApp (bot da Técnica).

Stack: React 18 + Vite + TypeScript + Tailwind (PWA) · servidor Node (`server.mjs` + `server/`) · Postgres da Shard (schemas `tecnica*`, policies por usuário) · padrão EFCsys.

## Estrutura
```
server.mjs        entrega o dist/, /api, /health, /version.json
server/           api.mjs (rotas), db.mjs (conexão e migrações), http.mjs (subida, IP, cabeçalhos, encerramento), master.mjs
db/*.sql          migrações aplicadas sozinhas na subida (db/origem/ guarda o SQL de origem do Supabase, não roda)
src/              telas, componentes, dados (shardApi) e modo demonstração
dist/             o app de tela JÁ MONTADO (vai no repositório, ver abaixo)
scripts/          papeis-admin.mjs (uma vez, admin do banco), criar-master.mjs, gerar-schema.mjs
tests/            api.test.mjs (banco descartável), servidor.test.mjs
docs/             arquitetura e projeto do banco na Shard
```

## Publicar na Shard (512 MB)
A Shard **não monta o app**: ela só roda `npm i` (que, pelo `.npmrc`, instala só o `pg`) e `node server.mjs`. Montar o app (Vite) passa de 500 MB; rodar o servidor usa uns 70 MB.

Por isso, a cada mudança em `src/`, `index.html`, `public/` ou na versão:
```bash
npm run preparar     # uma vez: instala também as ferramentas de build
npm run build        # gera o dist/ (e dist/versao.txt)
git add -A && git commit && git push   # o dist/ vai junto
```
- O CI (`.github/workflows/ci.yml`) monta de novo e falha se o `dist/` commitado não for o build do código.
- Na subida, o servidor avisa no log se o `dist/versao.txt` for de outra versão que o `package.json`.

Painel da Shard: comando de início `node server.mjs`, memória 512 MB, variáveis do `.env.example`.

## Rodar no computador
```bash
npm run preparar
npm run dev          # tela com Vite
APP_PORT=8088 DATABASE_URL=... APP_URL=http://localhost:8088 APP_SECRET=... node server.mjs
npm run build:demo   # prévia com dados fictícios (dist-demo/), sem banco
```

## Testes
```bash
npm run typecheck && npm run test:servidor && npm run test:oc && npm run test:comprovante
node tests/api.test.mjs http://localhost:8088   # só contra banco DESCARTÁVEL (Postgres local)
```

## Abertura
Depois do login e ao abrir já logado ou atualizar a página, as três barras da logo sobem, o capacete cai em cima e se abre no painel. O desenho mora no `index.html` (`#abertura`) e o movimento em `src/lib/capacete.ts`. Página nova dentro do painel já avisa que apareceu pelo `RequireModule`; tela fora dele usa `<PainelNaTela anima={false} />`.

Desenvolvido por EFCsys • Todos os direitos reservados.
