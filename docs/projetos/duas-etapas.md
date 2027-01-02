# Duas etapas para Admin e Master
Status: programado e testado na branch `duas-etapas` (28/12/2026); falta publicar, o Eric testar no celular e ligar `obrigatoria`

## Problema e objetivo
Quem descobre a senha de um administrador entra no sistema inteiro. Admin Master e Administrador passam a entrar com senha **e** código do Google Authenticator (TOTP). Colaborador e cliente não mudam.

## Fora do escopo
Duas etapas para colaborador e cliente; passkey; "lembrar aparelho" (a sessão já dura 30 dias); pedir a senha atual na troca de senha do Perfil.

## Como funciona
Variável `DUAS_ETAPAS`:
- `opcional` (padrão, também quando falta): pede o código só de admin que já cadastrou;
- `obrigatoria`: admin sem cadastro é levado a cadastrar logo depois da senha;
- `desligada`: ninguém é cobrado (saída de emergência).

| Rota | Quem | O que faz | Erro |
|---|---|---|---|
| `POST /api/auth/entrar` | todos | senha certa de admin cobrado: não cria sessão; cria uma etapa pendente (cookie httpOnly, 10 min) e responde `etapa: codigo` ou `cadastrar` | igual a hoje |
| `POST /api/auth/etapa/confirmar` | etapa pendente `codigo` | confere TOTP ou código de reserva e cria a sessão | "Código incorreto." / "Entre de novo com a sua senha." |
| `POST /api/auth/duas-etapas/iniciar` | etapa `cadastrar`, ou sessão de admin + senha (+ código, se já ativo) | gera o segredo e devolve o endereço `otpauth://` | "Senha incorreta." |
| `POST /api/auth/duas-etapas/ativar` | os mesmos | confere o primeiro código, ativa e devolve 8 códigos de reserva (uma única vez) | "Código incorreto." |
| `POST /api/auth/duas-etapas/recuperar` | admin sem sessão | autenticador + código de reserva trocam a senha e entram | mensagem única, sem dizer o que errou |
| `GET /api/auth/duas-etapas` | sessão de admin | ativo?, quantos códigos de reserva restam | — |
| `POST /api/usuarios` `reset_2fa` | Master, para outro admin | apaga o cadastro e derruba as sessões da pessoa | 403 |

Telas: passo do código no card de login (mesmo `CodigoOtp`, com o `Cadeado` no lado da marca, que só abre quando o servidor confirma), cadastro com QR, botão "Abrir no autenticador" (no celular não dá para ler o próprio QR) e chave para copiar; cartão no Perfil; "Zerar duas etapas" em Usuários.

## Regras de negócio
- R1. Sessão de admin cobrado só vale se nasceu com a segunda etapa. É conferido em `sessao()`, o único caminho de toda rota. Ligar `obrigatoria` derruba sessões antigas de admin; colaborador promovido também precisa entrar de novo.
- R2. TOTP: SHA-1, 6 números, 30 s, tolerância de 1 passo para cada lado. O mesmo passo não vale duas vezes.
- R3. 5 erros matam a etapa pendente. Por pessoa: 10 erros em 15 min ou 30 em 24 h bloqueiam o TOTP. O código de reserva continua valendo, para ninguém trancar o admin de fora.
- R4. Código de reserva: 10 caracteres, uso único, só o hash no banco.
- R5. Segredo cifrado no banco (AES-256-GCM, chave derivada do `APP_SECRET`). Segredo e códigos nunca vão para o log.
- R6. Admin cobrado não usa WhatsApp para nada (Eric, 28/12): recupera a senha com o código do Authenticator **e** um código de reserva (`POST /api/auth/duas-etapas/recuperar`); sem reserva, o Master gera a provisória, que aparece na tela dele. Provisória também passa pelo código. Colaborador e cliente seguem no WhatsApp.
- R7. Trocar de celular pede senha e código atual (ou de reserva); o antigo só deixa de valer quando o novo é confirmado.
- R7a. Refazer o cadastro também gera 8 códigos de reserva novos.
- R8. Ninguém zera as próprias duas etapas por Usuários.

## Dados e permissões
`db/008_duas_etapas.sql`, só em `tecnica_auth` (o papel das pessoas não lê): `duas_etapas` (user_id, segredo, segredo_novo, novo_de, ativo_em, ultimo_passo), `codigos_reserva`, `etapas_pendentes` (token_hash, user_id, versao, tipo, tentativas, expira_em) e `sessoes.duas_etapas boolean default false`. Nada é apagado nem transformado.

## Onde mexer
`server/duasEtapas.mjs` (novo), `server/api.mjs`, `db/008`, `src/data/{api,shardApi,demoApi}.ts`, `src/auth/AuthProvider.tsx`, `src/pages/auth/{Login,RecuperarSenha}.tsx`, `src/pages/{Perfil,Usuarios}.tsx`, testes, `.env.example`, `dist/`. Pacote novo só de build: `uqr` (desenha o QR; sem dependências).

## Decisões
- Autenticador em vez de WhatsApp: a recuperação de senha já usa o WhatsApp (seria o mesmo canal duas vezes) e o QR do bot fica dentro do app, então bot fora do ar trancaria os admins.
- `opcional` como padrão: publicar não tranca ninguém; o Eric cadastra e testa antes de ligar `obrigatoria`.

## Riscos e como voltar atrás
- Perder celular e reserva: outro Master zera. Master único: `DUAS_ETAPAS=desligada` no painel da Shard, entrar só com a senha, cadastrar o celular novo no Perfil e voltar a variável.
- Quem já tem a senha de um admin sem cadastro pode cadastrar o próprio celular antes dele, também em `opcional`: cadastrar todos logo depois de publicar.
- Trocar o `APP_SECRET` invalida os cadastros.
- Voltar ao deploy anterior é seguro: as tabelas novas ficam sem uso.

## Testes de aceite
Vetores da RFC 6238; cada regra R1 a R8 pela API num Postgres local; login, cadastro e Perfil no navegador em 375 px; suíte antiga verde.

## Revisão dos peixinhos
Um peixinho geral, 28/12:
- Sessão que ativa caía junto, com os códigos na tela (BLOQUEIA) → corrigida: `ativar` cria sessão nova já com a segunda etapa; o app só avança depois de "Já guardei".
- Etapa `cadastrar` antiga trocaria um cadastro já feito (BLOQUEIA) → corrigida: recusada se já ativo; `novo_de` prende o QR à etapa que o gerou.
- Limite por pessoa sem lugar no banco (BLOQUEIA) → corrigida: `tentativas_ip` com a chave `2fa:<id>`.
- Contagem desfeita pelo rollback e corrida entre pedidos → corrigidas, com teste de dois pedidos ao mesmo tempo.
- Master único sem saída → corrigida: em `desligada`, cadastrar outro celular pede só a senha.
- Troca de senha no Perfil derrubaria o admin; app antigo sem a tela do código; recarregar no meio; campo da reserva → corrigidos.
- Rota só para trocar a reserva → cortada: refazer o cadastro já gera outra.
- Valor errado na variável → o app não sobe e diz por quê.

## Testes
`npm run test:servidor` (inclui os vetores da RFC 6238), `tests/api.test.mjs` e `tests/duasEtapas.api.test.mjs` num Postgres local; cadastro, código, reserva e recuperação no navegador em 375 px, com o QR lido por um leitor de verdade. Falta: aparelho real (abrir o autenticador pelo botão, no Android e no iPhone).
