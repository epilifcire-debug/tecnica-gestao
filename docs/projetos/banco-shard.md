# Técnica Gestão: banco do Supabase para o Postgres da Shard
Status: aprovado (27/12, senhas provisórias); construído no ramo shard-postgres, falta publicar
Nível: Completo (migração com dados reais, login e permissões)

## Problema e objetivo
Hoje o app (v2.5.3, `tecnica.efcsys.com`, app "Tecnica Gestao" na Shard) é só o front: o navegador fala direto com o Supabase (projeto `avccmhhejrcdzgyrqmyj`) para dados, login (Supabase Auth), arquivos (Storage), tempo real e a Edge Function `admin-users`. O Eric quer tirar tudo do Supabase e usar o Postgres da Shard (servidor `efcsys`), como já foi feito na Agenda Point v2 e no Sistema PCD v2.

Deu certo quando:
- o app roda sem nenhuma variável `SUPABASE_*`;
- todas as tabelas, contas e arquivos do Supabase estão no banco da Shard, com contagens iguais;
- cada perfil (Master, Administrador, Colaborador, Cliente) vê e altera exatamente o que via antes;
- o Supabase continua intacto até o Eric mandar apagar.

## Fora do escopo
- Mudança de layout ou de regras de negócio (telas iguais).
- O bot de WhatsApp da Técnica (projeto separado, depois). O código de recuperar senha já nasce pronto para ele (ver "Login").
- Apagar o projeto no Supabase, tirar as variáveis antigas ou trocar o domínio: só com o "pode" do Eric.

## Como funciona
### Visão geral
O `server.mjs` deixa de só entregar arquivos e passa a ter uma API (`/api/*`). O navegador fala só com essa API; só o servidor fala com o banco (`DATABASE_URL` nunca vai para o navegador). A interface `Api` (`src/data/api.ts`) já separa o app do Supabase: entra uma terceira implementação, `src/data/shardApi.ts`, e as telas não mudam.

### Permissões: as policies (RLS) atuais continuam valendo
O app tem ~110 policies e ~30 funções `security definer` testadas (`supabase/tests/01_rls_teste.sql`). Reescrever isso em rotas seria o maior risco da migração. Então:
- O banco nasce de `supabase/tests/00_stub_supabase.sql` (adaptado) + `supabase/SETUP_COMPLETO.sql`, sem reescrever regra. Como o servidor `efcsys` é de todos os apps, um script (`scripts/gerar-schema.mjs`) troca, por palavra inteira, os nomes que colidiriam: `public` → `tecnica` (inclusive `schema public` e `in schema public`), `auth` → `tecnica_auth`, `storage` → `tecnica_storage`, `extensions` → `tecnica_ext` (onde fica o `pgcrypto`; `create extension` funciona, conferido), papéis `authenticated` → `tecnica_autenticado` e `anon` → `tecnica_anon`. O mesmo script gera o `01_rls_teste.sql` trocado, e é ele que prova que a troca não mudou nenhuma regra.
- `tecnica_auth.uid()` lê a identidade de uma configuração da transação (como o stub `supabase/tests/00_stub_supabase.sql` já faz).
- A cada pedido, o servidor abre uma transação curta, faz `SET LOCAL ROLE tecnica_autenticado` (papel sem login, sem BYPASSRLS, que não é dono das tabelas) e grava o id do usuário **tirado da sessão do servidor**, nunca do que o navegador mandou. As policies decidem o resto, igual ao Supabase.
- Funções `security definer` ficam com o dono das tabelas e continuam passando por cima das policies, como hoje.
- O app conecta com um usuário próprio, `tecnica_dono` (login, sem superusuário, dono dos três schemas, membro de `tecnica_autenticado` e `tecnica_anon`), conforme a skill postgres. Conferido na Shard: o usuário do painel é superusuário e pode criar papéis. Sem esses privilégios o desenho não funciona e não há saída de reserva: o app nunca roda como dono numa consulta de usuário.

### API do servidor
- `POST /api/dados/:op` (`list`, `get`, `insert`, `update`, `remove`, `removeWhere`): recebe tabela, filtros (`ListOpts`) e relações (`embed`). Tabela, coluna, relação e operador saem de **lista fixa** (tabelas do schema `tecnica` + `RELATIONS` de `src/data/schema.ts`); valores sempre como parâmetro (`$1`). Relações viram subconsulta `to_jsonb(...)` com o mesmo formato do PostgREST (`cliente: {id, nome}`), também sob RLS. Lista sem `limit` ganha limite máximo no servidor.
- Comportamentos do `supabaseApi.ts` mantidos: `remove` que não apaga nenhuma linha devolve `42501` (exclusão negada pela policy não pode parecer sucesso); `get`/`update`/`remove` aceitam `key` diferente de `id`, também da lista fixa de colunas. Limite máximo por lista = 1000, igual ao corte do Supabase hoje (Relatórios soma lançamentos sem `limit`).
- `POST /api/rpc/:fn`: só as 7 funções que o app chama (`aprovar_orcamento`, `duplicar_orcamento`, `gerar_parcelas`, `busca_global`, `dashboard_resumo`, `assinar_oc`, `revogar_assinaturas_oc`), com argumentos nomeados.
- `POST /api/usuarios`: a Edge Function `admin-users` portada, mesmas regras (só gestor ativo; só Master mexe em perfis administrativos; ninguém muda o próprio papel; banco impede ficar sem Master). Tudo numa transação só (conta + papel + perfil), com o id de quem chama gravado na transação, para os gatilhos `tg_protect_roles`/`tg_protect_profiles` valerem inteiros. Contrato novo, porque não há e-mail do Supabase: `create` sem senha e `reset_password` geram provisória de 6 números e a devolvem **uma vez** para a tela; o convite por e-mail sai. Muda só o aviso em `Usuarios.tsx` ("E-mail de redefinição enviado" → mostra a provisória) e em `AcessoClienteModal.tsx`; a senha mínima de 8 da troca continua.
- Arquivos: `POST /api/arquivos/:bucket` (upload), `GET /api/arquivos/:bucket/*` (download), `DELETE` (remover). Ficam em `bytea` em `tecnica_storage.objects` (`id`, `bucket_id`, `name`, `owner_id` preenchido pelo servidor com o id da sessão, `mime_type`, `tamanho`, `dados`, `created_at`); `tecnica_storage.buckets` guarda limite de tamanho e tipos (vem do próprio `insert` da migração). As policies de Storage atuais continuam valendo sobre ela. `avatars` e `empresa` abrem sem login (públicos hoje); `obras` e `documentos` exigem sessão ou link assinado por 30 min (HMAC com `APP_SECRET`), como a URL assinada de hoje. Mesmos limites de tamanho e tipo dos buckets.
- `/api/auth/*`: entrar, sair, sessão, trocar senha, recuperar senha (abaixo).
- `/health` e `/version.json` continuam; `/health` passa a conferir o banco.
- Proteção: toda rota que grava exige `Content-Type: application/json` (menos upload) e `Origin` igual a `APP_URL`. O service worker (`vite.config.ts`, `navigateFallbackDenylist`) ganha `/api/`, `/health` e `/version.json`, senão abrir um arquivo numa aba nova devolve a tela do app.

### Login
- Tabela `tecnica_auth.users` (id, email, encrypted_password, `raw_user_meta_data`, `raw_app_meta_data`, `banido`, `trocar_senha`, `provisoria_ate`, criada pelo stub com os nomes que os gatilhos leem) e `tecnica_auth.sessoes` (token aleatório com hash no banco, validade, versão). Cookie `httpOnly`, `Secure`, `SameSite=Lax`. Mesmo modelo da Agenda Point v2 (`authCore`).
- Entra com **usuário ou e-mail**. Função nova `tecnica.entrar(login, senha, ip)` resolve os dois caminhos, confere a senha com `crypt` do pgcrypto (o mesmo bcrypt `$2a$` do Supabase; senha nova com `gen_salt('bf')`, sem biblioteca de hash no Node) e conta tentativa nos dois: 10 erros por login ou 30 por IP em 15 min travam. Hoje o e-mail passa direto pelo `login_email` porque quem limitava era o Supabase Auth.
- Senha (decisão do Eric):
  - **A (recomendado):** ele cola a conexão direta do banco do Supabase como variável do app; a cópia leva os hashes e **todo mundo continua com a senha atual**, sem lista nem troca.
  - **B:** só com a chave do painel o Supabase não entrega senhas. Cada conta recebe **provisória de 6 números**, válida por 48 h, que morre com 5 erros e obriga a troca no 1º acesso; o Eric recebe a lista para repassar.
- Eric (`epilif.cire@gmail.com`) segue Admin Master.
- Recuperar senha: código de 6 números (skill `recuperar-senha`). Sem bot ainda: pelo e-mail se houver SMTP configurado; sem SMTP, o Admin Master usa "Redefinir senha" e entrega a provisória de 6 números. Quando o bot da Técnica existir, basta pôr `BOT_URL` e `BOT_INTEGRACAO_TOKEN`.
- Usuário desativado: as policies já negam tudo; o servidor também derruba as sessões dele na hora. O tempo real (`watchAccess`) vira só a revalidação que já existe (a cada 2 min e ao voltar para a aba).

### Estados na tela
Iguais aos de hoje (carregando, vazio, erro). Erros do banco chegam no mesmo formato (`code`, `message`), então `src/lib/errors.ts` continua traduzindo. Tela de "configuração faltando" passa a checar `/health` em vez de `SUPABASE_URL`.

## Dados e permissões
- Tabelas (29): clientes, profiles, user_roles, empresa_config, fornecedores, funcionarios, materiais, obras, obra_usuarios, obra_equipe, obra_etapas, rdos, obra_fotos, documentos, tarefas, orcamentos, orcamento_itens, contratos, lancamentos, material_movimentos, vistorias, laudos, compromissos, audit_log, ordens_compra, oc_itens, oc_pagamentos, oc_assinaturas, login_tentativas.
- Buckets: obras, documentos, avatars, empresa.
- Antes de copiar: conferir no Supabase quais migrações rodaram de fato (OCs e `sql-pendente-v2.3.2` podem não estar lá). O schema da Shard nasce com tudo; tabela que não existe no Supabase fica vazia e entra no relatório.
- Cópia (`scripts/importar-supabase.mjs`), rodando **dentro da Shard** (`exec` no app), com a chave service_role colada pelo Eric como variável do app:
  1. contas do Auth (id, e-mail, metadados) → `tecnica_auth.users`, sem disparar o gatilho que cria perfil (perfis vêm da cópia);
  2. tabelas na ordem das chaves estrangeiras, com os mesmos ids; como dono, `ALTER TABLE ... DISABLE TRIGGER USER` só durante a cópia (chaves estrangeiras continuam valendo), para não recalcular totais nem gravar auditoria falsa; colunas identity (`obras.codigo`, `orcamentos.numero`, `contratos.numero`, `audit_log.id`, `login_tentativas.id` e as demais) com `OVERRIDING SYSTEM VALUE` e depois `setval` no maior número;
  3. arquivos de cada bucket baixados e gravados com o mesmo caminho, lendo todas as subpastas e todas as páginas da listagem;
  4. contagem tabela a tabela e arquivo a arquivo, Supabase × Shard; os arquivos também são conferidos contra os caminhos gravados nas tabelas (`storage_path`, `comprovante_path` etc.), que é uma fonte independente da listagem; qualquer diferença para a cópia e é mostrada.
- Rodar de novo esvazia os três schemas da Técnica numa transação só e copia outra vez (para pegar o que mudou até a troca); as provisórias já geradas são mantidas. Depois da troca, o script grava uma marca e se recusa a rodar sem `--forcar`. Nunca toca em outro schema.
- Tamanho: conferir o total dos arquivos antes. O banco é dividido entre todos os apps; se passar de ~150 MB, avisar o Eric antes de copiar.

## Onde mexer
- `server.mjs` → passa a montar a API (arquivos novos em `server/`: `db.mjs` a partir de `efcsys-skills/skills/postgres/modelo/db.mjs`, `auth.mjs`, `dados.mjs`, `arquivos.mjs`, `usuarios.mjs`).
- `db/schema.sql` (gerado das migrações com os schemas trocados) + `db/shard-base.sql` (schemas, papéis, `uid()`, `foldername()`, tabelas de auth/sessão/código/arquivos).
- `src/data/shardApi.ts` (novo), `src/data/api.ts` (usa shardApi fora do demo), `src/lib/env.ts` e `src/lib/supabase.ts` (sai), `src/pages/auth/*` (1º acesso com troca obrigatória, tela do código).
- `scripts/importar-supabase.mjs` (novo), `package.json` (+`pg`, `bcryptjs`; sai `@supabase/supabase-js` depois da troca).
- Variáveis: `DATABASE_URL`, `DB_SCHEMA=tecnica`, `DATABASE_SSL`, `DB_POOL_MAX`, `APP_URL`, `APP_SECRET`, `MASTER_EMAIL`, `SENHA_PROVISORIA_HORAS`, opcionais `SMTP_*`/`EMAIL_REMETENTE`, `BOT_URL`/`BOT_INTEGRACAO_TOKEN`; só para a cópia: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. `.env` modelo entregue sem segredos.
- Versão: 3.0.0 (login, rodapé "by: efcsys" e `/version.json`).

## Decisões
- **Manter as policies no banco** (papel + identidade por transação) em vez de reescrever as permissões em cada rota. Motivo: reaproveita regras já testadas e o teste `01_rls_teste.sql` continua servindo. A skill postgres manda o servidor proteger os dados: aqui o servidor continua sendo o único que fala com o banco e quem define a identidade; o banco só aplica as regras que já existem.
- **Schema `tecnica` no servidor `efcsys`**, como os outros apps. Não achei um banco novo da Técnica na Shard (só o `efcsys`); se o Eric criou outro, troca só a `DATABASE_URL`.
- **Arquivos em `bytea`** (padrão dos outros apps), em vez de CDN da Shard. Descartado CDN: mais uma credencial e as regras por obra teriam de ser refeitas.
- **Mesmo app da Shard** (1 GB) e branch `shard-postgres`; sem app de teste, porque sobra só 1 GB no plano e ele fica para o bot da Técnica.
- **Schema no banco `database`**, não um banco separado dentro do servidor: o backup automático da Shard só copia o banco `database`.
- **Banco confirmado pelo Eric (27/12): o `efcsys` mesmo**, sem banco novo; a Técnica fica separada nos schemas `tecnica*`. O futuro bot da Técnica terá usuário de banco próprio (`tecnica_bot`, login, sem superusuário) com acesso só aos schemas da Técnica, e só ao que ele precisar; nenhum outro app enxerga a Técnica e a Técnica não enxerga os outros apps. O teste antes da troca é local (Postgres 16 neste ambiente) + a cópia real no schema `tecnica`, que não mexe no app no ar.
- Descartado o banco tipo "supabase" da Shard: pede 2 GB de RAM.

## Riscos e como voltar atrás
- **Permissão errada** (o maior risco): rodar `01_rls_teste.sql` adaptado contra o schema novo, mais teste por perfil pela API. Rota de dados nega tabela/coluna fora da lista.
- **Esquecer o `SET LOCAL ROLE`** num caminho: toda consulta de usuário passa por uma única função (`comUsuario`) e há teste que falha se uma consulta rodar como dono.
- **Dado criado entre a cópia e a troca**: copiar de novo logo antes de publicar. Celular com o PWA antigo não grava mais no Supabase depois da troca, porque o `/config.js` novo não entrega as chaves do Supabase (o app antigo cai na tela de configuração e o aviso de nova versão aparece).
- **Senhas**: todo mundo troca no 1º acesso (ou não, se vier a conexão direta).
- **Banco dividido**: consultas com limite e pool de 5; arquivos grandes podem pesar no backup de todos.
- **Volta**: `restore_deploy` para o deploy atual (v2.5.3) e as variáveis do Supabase continuam no app até o Eric mandar tirar. O que for criado depois da troca ficaria só na Shard.

## Testes de aceite
1. Migração roda em banco vazio e de novo sem erro.
2. `01_rls_teste.sql` adaptado passa inteiro.
3. Pela API, com uma conta de cada perfil: colaborador não vê financeiro nem obra alheia; cliente só vê a própria obra e o que está liberado; administrador não mexe em Master; usuário inativo perde acesso na hora.
4. Arquivo de obra: quem não tem acesso à obra recebe 403; link assinado vence em 30 min.
5. Entrar com usuário e com e-mail; provisória obriga troca; 10 erros travam o login por 15 min.
6. Cópia real: contagens Supabase × Shard iguais em todas as tabelas e buckets.
7. Build sem nenhuma referência a `supabase.co`; `/health` mostra 3.0.0 e banco ok.

## Revisão dos peixinhos
Rodada 1 (Leitor, Crítico, Simplificador), 27/12:
- Rodada com o Eric: banco = efcsys (confirmado), schema separado, bot com usuário que só vê a Técnica.
- Papéis `authenticated`/`anon` não eram trocados (BLOQUEIA, 2 peixinhos) → corrigida: troca por palavra inteira de schemas e papéis, provada pelo teste de RLS trocado.
- Reserva "roda com o usuário do painel" deixaria todo mundo ver tudo (BLOQUEIA) → corrigida: privilégios conferidos na Shard; sem reserva.
- Limite de tentativas não cobria login por e-mail, provisória de 6 números seria adivinhável (BLOQUEIA) → corrigida: `tecnica.entrar` conta tentativa por login e por IP nos dois caminhos; provisória morre com 5 erros.
- Usar um banco só da Técnica e o SQL sem troca nenhuma (BLOQUEIA, Simplificador) → recusada: o backup automático da Shard só cobre o banco `database`, e não achei banco novo da Técnica na Shard. Se o Eric criou outro, revemos.
- `session_replication_role` pede superusuário e desliga chaves estrangeiras → corrigida: `DISABLE TRIGGER USER`.
- Colunas identity quebrariam a numeração → corrigida: `OVERRIDING SYSTEM VALUE` + `setval`.
- `/api/usuarios` dependia de e-mail do Supabase e de 3 passos soltos → corrigida: contrato novo com provisória na tela, transação única.
- PWA antigo gravando no Supabase, service worker engolindo `/api`, CSRF, listagem paginada do Storage, `remove` com 0 linhas, `key`, limite 1000, colunas exatas de `storage.objects`/`buckets`/`users`, funções de RPC listadas → corrigidas.
- Conexão direta do Supabase como caminho principal (Simplificador) → decisão do Eric (opção A).
- `bcryptjs` → cortado: hash no banco com pgcrypto.

## Como ficou (27/12)
- `scripts/papeis-admin.mjs` (uma vez, com o usuário do painel; na Shard o nome do dono leva o id do banco e um ponto na frente, exigência do proxy), `db/001_base.sql`, `db/002_tecnica.sql` (gerado por `scripts/gerar-schema.mjs`), `db/003_entrar.sql`. O servidor aplica os `db/*.sql` ao subir (`server/db.mjs`, modelo do efcsys-skills).
- `server/api.mjs`: dados, RPC, arquivos, login, código de senha e usuários. `src/data/shardApi.ts` no lugar do `supabaseApi.ts`; `@supabase/supabase-js` saiu do app.
- Senha com o `crypt` do pgcrypto (sem biblioteca de hash no Node).
- Admin Master: criado ao subir o app quando não há nenhum, com `MASTER_EMAIL` e `MASTER_SENHA` (o Eric digita a senha no painel; vale 48 h, troca no 1º acesso). Assim nenhuma senha passa pela conversa.
- Recuperar senha: código pelo WhatsApp via bot da Técnica (`BOT_URL`/`BOT_INTEGRACAO_TOKEN`, rota `POST /api/enviar` do bot). Envio por e-mail ficou de fora: não há SMTP configurado; sem bot, o Admin Master gera a provisória.
- Testes: `01_rls_teste.sql` trocado passou inteiro (125 conferências) e `tests/api.test.mjs` (29 conferências) num Postgres local.
- Banco do Supabase: o Eric disse (27/12) que está quase vazio, app ainda em desenvolvimento. Começar limpo ou copiar: decisão pendente.
