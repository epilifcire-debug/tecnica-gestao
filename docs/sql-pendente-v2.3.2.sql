-- Técnica Gestão v2.3.2 — colar inteiro no SQL Editor do Supabase e clicar em Run.
-- Junta as duas migrações que ainda não estão no banco. Pode rodar mais de uma vez sem problema.

-- 1) supabase/migrations/20261202000100_assinatura_link_www.sql
-- Assinatura "by: efcsys" passa a apontar para https://www.efcsys.com
alter table public.empresa_config alter column assinatura_link set default 'https://www.efcsys.com';
update public.empresa_config
   set assinatura_link = 'https://www.efcsys.com'
 where assinatura_link in ('https://efcsys.com', 'http://efcsys.com', 'https://efcsys.com/', 'efcsys.com');

-- 2) supabase/migrations/20261211000200_login_seguro.sql
-- =====================================================================
-- 0010 · Login por usuário sem expor e-mail
-- Antes: login_email(login) era aberta a quem não entrou e devolvia o
-- e-mail real de qualquer nome de usuário (dava para descobrir e-mails).
-- Agora: login_email(login, senha) só devolve o e-mail de acesso quando a
-- senha confere. Sem senha certa, a resposta é sempre nula (mesma mensagem
-- genérica na tela), tenha ou não o usuário. Limite: 10 tentativas erradas
-- por usuário a cada 15 minutos.
-- O login por usuário OU e-mail continua funcionando igual para quem usa.
-- =====================================================================

create table if not exists public.login_tentativas (
  id        bigint generated always as identity primary key,
  login     text not null,
  criado_em timestamptz not null default now()
);
create index if not exists login_tentativas_login_idx on public.login_tentativas (login, criado_em desc);
alter table public.login_tentativas enable row level security;
revoke all on public.login_tentativas from public, anon, authenticated;

create or replace function public.login_email(p_login text, p_senha text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  l text := lower(trim(coalesce(p_login, '')));
  v_email text;
  v_hash  text;
  v_ativo boolean;
begin
  if l = '' or length(l) > 254 or coalesce(p_senha, '') = '' or length(p_senha) > 200 then return null; end if;
  -- e-mail digitado: nada a resolver (não consulta nem confirma nada)
  if position('@' in l) > 0 then return l; end if;

  delete from public.login_tentativas where criado_em < now() - interval '1 day';
  if (select count(*) from public.login_tentativas
       where login = l and criado_em > now() - interval '15 minutes') >= 10 then
    raise exception 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' using errcode = 'P0001';
  end if;

  select u.email, u.encrypted_password, p.ativo
    into v_email, v_hash, v_ativo
    from public.profiles p join auth.users u on u.id = p.id
   where p.username = l;

  if v_hash is null or v_hash = '' then
    perform extensions.crypt(p_senha, extensions.gen_salt('bf'));  -- mesmo tempo de resposta
    insert into public.login_tentativas (login) values (l);
    return null;
  end if;
  if extensions.crypt(p_senha, v_hash) <> v_hash then
    insert into public.login_tentativas (login) values (l);
    return null;
  end if;

  -- senha certa: só agora pode dizer que o acesso está desativado
  if not coalesce(v_ativo, false) then
    raise exception 'Seu acesso está desativado. Procure o administrador.' using errcode = 'P0001';
  end if;
  delete from public.login_tentativas where login = l;
  return v_email;
end $$;
revoke execute on function public.login_email(text, text) from public;
grant execute on function public.login_email(text, text) to anon, authenticated;

-- a versão antiga, que devolvia o e-mail sem senha, sai do ar
drop function if exists public.login_email(text);

notify pgrst, 'reload schema';
