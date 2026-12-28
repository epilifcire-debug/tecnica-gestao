-- Duas etapas (Google Authenticator) para Admin e Master. Ver docs/projetos/duas-etapas.md.
-- Tudo em tecnica_auth: o papel das pessoas (tecnica_autenticado) não lê nem grava aqui.
alter table tecnica_auth.sessoes add column duas_etapas boolean not null default false;

create table tecnica_auth.duas_etapas (
  user_id      uuid primary key references tecnica_auth.users(id) on delete cascade,
  segredo      text,                         -- cifrado no servidor (AES-256-GCM)
  segredo_novo text,                         -- esperando o primeiro código; o antigo vale até lá
  novo_de      text,                         -- etapa que gerou o segredo_novo (nulo: veio do Perfil); outra etapa não aproveita
  ativo_em     timestamptz,
  ultimo_passo bigint not null default 0     -- o mesmo código não vale duas vezes
);
create table tecnica_auth.codigos_reserva (
  user_id     uuid not null references tecnica_auth.users(id) on delete cascade,
  codigo_hash text not null,
  usado_em    timestamptz,
  primary key (user_id, codigo_hash)
);
create table tecnica_auth.etapas_pendentes (  -- senha certa, falta o código
  token_hash text primary key,
  user_id    uuid not null references tecnica_auth.users(id) on delete cascade,
  versao     integer not null,
  tipo       text not null check (tipo in ('codigo', 'cadastrar')),
  tentativas integer not null default 0,
  expira_em  timestamptz not null
);
create index etapas_pendentes_user_idx on tecnica_auth.etapas_pendentes (user_id);
