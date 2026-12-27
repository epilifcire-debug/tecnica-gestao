-- Rodar UMA vez com o usuário do painel (superusuário), antes do 1º deploy:
--   psql "$DATABASE_ADMIN_URL" -v senha="'SENHA_FORTE'" -f db/admin/papeis.sql
-- Cria o dono da Técnica (sem superusuário), os papéis das policies e os schemas só da Técnica.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'tecnica_anon') then create role tecnica_anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'tecnica_autenticado') then create role tecnica_autenticado nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'tecnica_dono') then create role tecnica_dono login connection limit 10; end if;
end $$;
alter role tecnica_dono password :senha;
grant tecnica_anon, tecnica_autenticado to tecnica_dono;   -- o dono troca de papel a cada pedido (SET LOCAL ROLE)
grant connect on database database to tecnica_dono;
create schema if not exists tecnica authorization tecnica_dono;
create schema if not exists tecnica_auth authorization tecnica_dono;
create schema if not exists tecnica_storage authorization tecnica_dono;
create schema if not exists tecnica_ext authorization tecnica_dono;
create extension if not exists pgcrypto with schema tecnica_ext;
grant usage on schema tecnica_ext to tecnica_anon, tecnica_autenticado;
