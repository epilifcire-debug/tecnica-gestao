-- Base que o Supabase dava pronta (Auth e Storage), no mínimo que o SQL da Técnica usa.
-- Schemas, papéis e pgcrypto já foram criados por scripts/papeis-admin.mjs.
create table tecnica_auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  encrypted_password text,
  raw_user_meta_data jsonb not null default '{}',
  raw_app_meta_data  jsonb not null default '{}',
  banido             boolean not null default false,
  trocar_senha       boolean not null default false,   -- senha provisória: troca obrigatória no próximo login
  provisoria_ate     timestamptz,                      -- provisória vale 48 h
  provisoria_erros   integer not null default 0,       -- provisória morre com 5 erros
  sessao_versao      integer not null default 1,       -- trocar derruba todas as sessões
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index users_email_idx on tecnica_auth.users (lower(email));

create function tecnica_auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create table tecnica_auth.sessoes (
  token_hash text primary key,                         -- sha256 do token do cookie
  user_id    uuid not null references tecnica_auth.users(id) on delete cascade,
  versao     integer not null,
  criado_em  timestamptz not null default now(),
  expira_em  timestamptz not null
);
create index sessoes_user_id_idx on tecnica_auth.sessoes (user_id);

create table tecnica_auth.tentativas_ip (
  id        bigint generated always as identity primary key,
  ip        text not null,
  criado_em timestamptz not null default now()
);
create index tentativas_ip_idx on tecnica_auth.tentativas_ip (ip, criado_em desc);

create table tecnica_auth.codigos_senha (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references tecnica_auth.users(id) on delete cascade,
  codigo_hash text not null,
  expira_em   timestamptz not null,
  tentativas  integer not null default 0,
  usado       boolean not null default false,
  created_at  timestamptz not null default now()
);
create index codigos_senha_user_idx on tecnica_auth.codigos_senha (user_id, created_at desc);

create table tecnica_storage.buckets (
  id text primary key, name text, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table tecnica_storage.objects (
  id         uuid primary key default gen_random_uuid(),
  bucket_id  text not null references tecnica_storage.buckets(id),
  name       text not null,
  owner_id   text,                                     -- id da sessão, preenchido pelo servidor
  mime_type  text,
  tamanho    bigint,
  dados      bytea,
  created_at timestamptz not null default now(),
  unique (bucket_id, name)
);
alter table tecnica_storage.objects enable row level security;
create function tecnica_storage.foldername(name text) returns text[] language sql immutable
as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;

grant usage on schema tecnica, tecnica_auth, tecnica_storage to tecnica_anon, tecnica_autenticado;
grant execute on function tecnica_auth.uid() to tecnica_anon, tecnica_autenticado;
grant select, insert, update, delete on tecnica_storage.objects to tecnica_autenticado;
grant select on tecnica_storage.buckets to tecnica_autenticado;
-- como no Supabase: o que for criado em tecnica nasce liberado aos dois papéis; o SQL da Técnica tira do anônimo e as policies decidem
alter default privileges in schema tecnica grant all on tables to tecnica_anon, tecnica_autenticado;
alter default privileges in schema tecnica grant all on sequences to tecnica_anon, tecnica_autenticado;
alter default privileges in schema tecnica grant execute on functions to tecnica_anon, tecnica_autenticado;
