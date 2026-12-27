-- Login próprio (substitui o Supabase Auth): usuário OU e-mail, senha bcrypt do pgcrypto (mesmo $2a$ do Supabase).
-- Conta tentativa nos dois caminhos: 10 erros por login ou 30 por IP em 15 min travam.
-- Falha devolve 0 linhas (não erro), para as tentativas ficarem gravadas.
create function tecnica_auth.entrar(p_login text, p_senha text, p_ip text)
returns table (user_id uuid, email text, trocar_senha boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  l    text := lower(trim(coalesce(p_login, '')));
  v_ip text := left(coalesce(p_ip, ''), 64);
  u    tecnica_auth.users;
  v_ok boolean;
begin
  if l = '' or length(l) > 254 or coalesce(p_senha, '') = '' or length(p_senha) > 200 then return; end if;
  delete from tecnica.login_tentativas where criado_em < now() - interval '1 day';
  delete from tecnica_auth.tentativas_ip where criado_em < now() - interval '1 day';
  if (select count(*) from tecnica.login_tentativas where login = l and criado_em > now() - interval '15 minutes') >= 10
     or (select count(*) from tecnica_auth.tentativas_ip t where t.ip = v_ip and criado_em > now() - interval '15 minutes') >= 30 then
    raise exception 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' using errcode = 'P0001';
  end if;

  select x.* into u from tecnica_auth.users x
    left join tecnica.profiles p on p.id = x.id
   where case when position('@' in l) > 0 then lower(x.email) = l else p.username = l end
   limit 1;

  v_ok := u.id is not null and coalesce(u.encrypted_password, '') <> ''
          and tecnica_ext.crypt(p_senha, u.encrypted_password) = u.encrypted_password
          and not (u.trocar_senha and u.provisoria_ate is not null and u.provisoria_ate < now());
  if u.id is null then perform tecnica_ext.crypt(p_senha, tecnica_ext.gen_salt('bf')); end if;  -- mesmo tempo de resposta

  if not v_ok then
    insert into tecnica.login_tentativas (login) values (l);
    insert into tecnica_auth.tentativas_ip (ip) values (v_ip);
    if u.id is not null and u.trocar_senha and u.provisoria_ate is not null then  -- provisória morre com 5 erros
      update tecnica_auth.users x
         set provisoria_erros = x.provisoria_erros + 1,
             encrypted_password = case when x.provisoria_erros + 1 >= 5 then null else x.encrypted_password end
       where x.id = u.id;
    end if;
    return;
  end if;

  if u.banido or not coalesce((select p.ativo from tecnica.profiles p where p.id = u.id), false) then
    raise exception 'Seu acesso está desativado. Procure o administrador.' using errcode = 'P0001';
  end if;
  delete from tecnica.login_tentativas where login = l;
  update tecnica_auth.users x set provisoria_erros = 0 where x.id = u.id and x.provisoria_erros > 0;
  return query select u.id, u.email, u.trocar_senha;
end $$;
revoke execute on function tecnica_auth.entrar(text, text, text) from public;

create function tecnica_auth.hash_senha(p_senha text) returns text
language sql volatile set search_path = '' as $$ select tecnica_ext.crypt(p_senha, tecnica_ext.gen_salt('bf')) $$;
revoke execute on function tecnica_auth.hash_senha(text) from public;
