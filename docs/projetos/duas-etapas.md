# Duas etapas para Admin e Master
Status: aprovado pelo Eric (28/12/2026), em revisão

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
| `POST /api/auth/duas-etapas/reserva` | sessão de admin + código | troca os 8 códigos de reserva | "Código incorreto." |
| `GET /api/auth/duas-etapas` | sessão de admin | ativo?, quantos códigos de reserva restam | — |
| `POST /api/usuarios` `reset_2fa` | Master, para outro admin | apaga o cadastro e derruba as sessões da pessoa | 403 |

Telas: passo do código no card de login (mesmo `CodigoOtp`), cadastro com QR, botão "Abrir no autenticador" (no celular não dá para ler o próprio QR) e chave para copiar; cartão no Perfil; "Zerar duas etapas" em Usuários.

## Regras de negócio
- R1. Sessão de admin cobrado só vale se nasceu com a segunda etapa. É conferido em `sessao()`, o único caminho de toda rota. Ligar `obrigatoria` derruba sessões antigas de admin; colaborador promovido também precisa entrar de novo.
- R2. TOTP: SHA-1, 6 números, 30 s, tolerância de 1 passo para cada lado. O mesmo passo não vale duas vezes.
- R3. 5 erros matam a etapa pendente. Por pessoa: 10 erros em 15 min ou 30 em 24 h bloqueiam o TOTP. O código de reserva continua valendo, para ninguém trancar o admin de fora.
- R4. Código de reserva: 10 caracteres, uso único, só o hash no banco.
- R5. Segredo cifrado no banco (AES-256-GCM, chave derivada do `APP_SECRET`). Segredo e códigos nunca vão para o log.
- R6. Recuperar senha pelo WhatsApp troca a senha, mas admin cadastrado ainda passa pelo código. Provisória também.
- R7. Trocar de celular pede senha e código atual (ou de reserva); o antigo só deixa de valer quando o novo é confirmado.
- R8. Ninguém zera as próprias duas etapas por Usuários.

## Dados e permissões
`db/008_duas_etapas.sql`, só em `tecnica_auth` (o papel das pessoas não lê): `duas_etapas` (user_id, segredo, segredo_novo, ativo_em, ultimo_passo), `codigos_reserva`, `etapas_pendentes` (token_hash, user_id, versao, tipo, tentativas, expira_em) e `sessoes.duas_etapas boolean default false`. Nada é apagado nem transformado.

## Onde mexer
`server/duasEtapas.mjs` (novo), `server/api.mjs`, `db/008`, `src/data/{api,shardApi,demoApi}.ts`, `src/auth/AuthProvider.tsx`, `src/pages/auth/{Login,RecuperarSenha}.tsx`, `src/pages/{Perfil,Usuarios}.tsx`, testes, `.env.example`, `dist/`. Pacote novo só de build: `uqr` (desenha o QR; sem dependências).

## Decisões
- Autenticador em vez de WhatsApp: a recuperação de senha já usa o WhatsApp (seria o mesmo canal duas vezes) e o QR do bot fica dentro do app, então bot fora do ar trancaria os admins.
- `opcional` como padrão: publicar não tranca ninguém; o Eric cadastra e testa antes de ligar `obrigatoria`.

## Riscos e como voltar atrás
- Perder celular e reserva: outro Master zera; sem outro Master, `DUAS_ETAPAS=desligada` no painel da Shard.
- Quem já tem a senha de um admin sem cadastro pode cadastrar o próprio celular quando estiver `obrigatoria`: todos cadastram antes de ligar.
- Trocar o `APP_SECRET` invalida os cadastros.
- Voltar ao deploy anterior é seguro: as tabelas novas ficam sem uso.

## Testes de aceite
Vetores da RFC 6238; cada regra R1 a R8 pela API num Postgres local; login, cadastro e Perfil no navegador em 375 px; suíte antiga verde.

## Revisão dos peixinhos
