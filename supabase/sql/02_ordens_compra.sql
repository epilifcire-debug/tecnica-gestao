-- Atualização v2.3.0 — rode no SQL Editor se o banco já foi criado com o SETUP_COMPLETO anterior.
-- =====================================================================
-- Ordens de Compra (OC) por obra + itens + pagamentos
-- Modelo do "Relatório de Custos" da Técnica Engenharia:
--   total das OCs · pagamentos comprovados · pagamento informado sem comprovante
--   · saldo sem pagamento confirmado · compras a regularizar (sem valor)
-- =====================================================================

do $$ begin
  create type public.oc_situacao as enum ('a_regularizar','rascunho','emitida','cancelada');
exception when duplicate_object then null; end $$;
do $$ begin
  -- situação manual enquanto não há pagamento lançado
  create type public.oc_status_pagamento as enum ('pendente','a_confirmar','faturado');
exception when duplicate_object then null; end $$;

create table if not exists public.ordens_compra (
  id                uuid primary key default gen_random_uuid(),
  obra_id           uuid not null references public.obras(id) on delete cascade,
  ano               int not null default extract(year from current_date)::int,
  numero            int,                                   -- sequência por obra/ano (OC 010/2026)
  situacao          public.oc_situacao not null default 'rascunho',
  fornecedor_nome   text not null check (length(trim(fornecedor_nome)) >= 2),
  fornecedor_cnpj   text,
  objeto            text not null,                         -- resumo: "areia e cimento; Bianco 18 L"
  data_emissao      date not null default current_date,
  data_compra       date,
  solicitante       text,
  forma_pagamento   text,
  dados_pagamento   text,                                  -- Pix, boleto, conta…
  local_utilizacao  text,
  prazo_entrega     date,
  recebido_em       date,
  status_pagamento  public.oc_status_pagamento not null default 'pendente',
  nf_numero         text,
  condicoes         text,                                  -- uma condição por linha (vira lista no PDF)
  observacoes       text,                                  -- pendências / informações
  total             numeric(14,2) not null default 0,      -- soma dos itens (trigger)
  created_by        uuid references auth.users(id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (obra_id, ano, numero)
);
create index if not exists ordens_compra_obra_idx on public.ordens_compra (obra_id, ano, numero);
create trigger ordens_compra_updated_at before update on public.ordens_compra
  for each row execute function public.tg_set_updated_at();

-- numeração automática: próxima OC da obra no ano (compras "a regularizar" ficam sem número)
create or replace function public.tg_oc_numero()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.situacao <> 'a_regularizar' and new.numero is null then
    perform pg_advisory_xact_lock(hashtext(new.obra_id::text || new.ano::text));
    select coalesce(max(numero), 0) + 1 into new.numero
      from public.ordens_compra where obra_id = new.obra_id and ano = new.ano;
  end if;
  return new;
end $$;
create trigger ordens_compra_numero before insert or update of situacao on public.ordens_compra
  for each row execute function public.tg_oc_numero();

create table if not exists public.oc_itens (
  id              uuid primary key default gen_random_uuid(),
  oc_id           uuid not null references public.ordens_compra(id) on delete cascade,
  ordem           int not null default 0,
  descricao       text not null,
  unidade         text not null default 'un.',
  quantidade      numeric(14,3) not null default 1 check (quantidade > 0),
  valor_unitario  numeric(14,2) not null default 0 check (valor_unitario >= 0),
  subtotal        numeric(14,2) generated always as (round(quantidade * valor_unitario, 2)) stored,
  created_at      timestamptz not null default now()
);
create index if not exists oc_itens_oc_idx on public.oc_itens (oc_id, ordem);

create or replace function public.tg_oc_total()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid := coalesce(new.oc_id, old.oc_id);
begin
  update public.ordens_compra
     set total = coalesce((select sum(subtotal) from public.oc_itens where oc_id = v), 0)
   where id = v;
  return null;
end $$;
create trigger oc_itens_total after insert or update or delete on public.oc_itens
  for each row execute function public.tg_oc_total();

create table if not exists public.oc_pagamentos (
  id                uuid primary key default gen_random_uuid(),
  oc_id             uuid not null references public.ordens_compra(id) on delete cascade,
  data              date not null default current_date,
  valor             numeric(14,2) not null check (valor > 0),
  comprovado        boolean not null default false,       -- false = "pago informado, sem comprovante"
  recebedor         text,
  comprovante_path  text,                                  -- bucket "obras": {obra_id}/oc/...
  observacao        text,
  created_by        uuid references auth.users(id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now()
);
create index if not exists oc_pagamentos_oc_idx on public.oc_pagamentos (oc_id, data);

-- ---------------------------------------------------------------- Assinatura eletrônica
-- Cada OC é assinada por duas partes: Técnica (admin) e cliente da obra.
-- A assinatura guarda quem assinou, quando e o hash SHA-256 do conteúdo da OC naquele momento.
create table if not exists public.oc_assinaturas (
  id              uuid primary key default gen_random_uuid(),
  oc_id           uuid not null references public.ordens_compra(id) on delete cascade,
  parte           text not null check (parte in ('tecnica','cliente')),
  user_id         uuid not null references auth.users(id) on delete restrict,
  nome            text not null,
  documento_hash  text not null,
  assinatura_img  text check (assinatura_img is null or (assinatura_img like 'data:image/png;base64,%' and length(assinatura_img) < 300000)),
  user_agent      text,
  assinado_em     timestamptz not null default now(),
  unique (oc_id, parte)
);

-- hash do que foi assinado: cabeçalho comercial + itens (pagamentos e status ficam fora, mudam depois)
create or replace function public.oc_conteudo_hash(p_oc uuid)
returns text language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'oc', jsonb_build_object('obra', o.obra_id, 'numero', o.numero, 'ano', o.ano, 'fornecedor', o.fornecedor_nome,
          'cnpj', o.fornecedor_cnpj, 'objeto', o.objeto, 'emissao', o.data_emissao, 'forma', o.forma_pagamento,
          'dados', o.dados_pagamento, 'local', o.local_utilizacao, 'condicoes', o.condicoes, 'total', o.total),
    'itens', coalesce((select jsonb_agg(jsonb_build_array(i.descricao, i.unidade, i.quantidade, i.valor_unitario) order by i.ordem, i.created_at)
                         from public.oc_itens i where i.oc_id = o.id), '[]'::jsonb))::text, 'UTF8')), 'hex')
    from public.ordens_compra o where o.id = p_oc
$$;

create or replace function public.assinar_oc(p_oc uuid, p_nome text, p_img text default null, p_user_agent text default null)
returns public.oc_assinaturas language plpgsql security definer set search_path = '' as $$
declare v_oc public.ordens_compra; v_parte text; r public.oc_assinaturas;
begin
  v_parte := case when public.is_gestor() then 'tecnica' when public.current_app_role() = 'cliente' then 'cliente' end;
  if v_parte is null then raise exception 'Sem permissão para assinar' using errcode = '42501'; end if;
  select * into v_oc from public.ordens_compra where id = p_oc for update;
  if not found or not public.can_access_obra(v_oc.obra_id) then raise exception 'OC não encontrada' using errcode = 'P0002'; end if;
  if v_oc.situacao <> 'emitida' then raise exception 'Só OCs emitidas podem ser assinadas' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_nome, ''))) < 3 then raise exception 'Informe o nome completo de quem assina' using errcode = 'P0001'; end if;
  insert into public.oc_assinaturas (oc_id, parte, user_id, nome, documento_hash, assinatura_img, user_agent)
  values (p_oc, v_parte, auth.uid(), trim(p_nome), public.oc_conteudo_hash(p_oc), p_img, left(p_user_agent, 300))
  returning * into r;
  return r;
exception when unique_violation then
  raise exception 'Esta OC já foi assinada por esta parte' using errcode = 'P0001';
end $$;

-- gestor desfaz as assinaturas para corrigir a OC (fica no audit_log)
create or replace function public.revogar_assinaturas_oc(p_oc uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_gestor() then raise exception 'Sem permissão' using errcode = '42501'; end if;
  delete from public.oc_assinaturas where oc_id = p_oc;
end $$;

-- OC assinada não muda de conteúdo (status, NF, recebimento e observações continuam livres)
create or replace function public.tg_oc_travada()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.oc_assinaturas a where a.oc_id = old.id) and
     (new.fornecedor_nome, new.fornecedor_cnpj, new.objeto, new.data_emissao, new.forma_pagamento, new.dados_pagamento,
      new.local_utilizacao, new.condicoes, new.situacao, new.numero, new.obra_id)
     is distinct from
     (old.fornecedor_nome, old.fornecedor_cnpj, old.objeto, old.data_emissao, old.forma_pagamento, old.dados_pagamento,
      old.local_utilizacao, old.condicoes, old.situacao, old.numero, old.obra_id) then
    raise exception 'OC assinada: revogue as assinaturas para alterar o conteúdo' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger ordens_compra_travada before update on public.ordens_compra for each row execute function public.tg_oc_travada();

create or replace function public.tg_oc_itens_travada()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid := case when tg_op = 'DELETE' then old.oc_id else new.oc_id end;
begin
  -- exclusão em cascata da OC inteira é permitida
  if exists (select 1 from public.oc_assinaturas a where a.oc_id = v)
     and (tg_op <> 'DELETE' or exists (select 1 from public.ordens_compra where id = v)) then
    raise exception 'OC assinada: revogue as assinaturas para alterar os itens' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger oc_itens_travada before insert or update or delete on public.oc_itens for each row execute function public.tg_oc_itens_travada();

-- ---------------------------------------------------------------- RLS
-- Ambiente restrito: só administradores e o cliente da obra. Colaborador não acessa OCs.
alter table public.ordens_compra enable row level security;
alter table public.oc_itens enable row level security;
alter table public.oc_pagamentos enable row level security;
alter table public.oc_assinaturas enable row level security;

create policy oc_select on public.ordens_compra for select to authenticated
  using (public.is_gestor() or (public.current_app_role() = 'cliente' and situacao = 'emitida' and public.can_access_obra(obra_id)));
create policy oc_write on public.ordens_compra for all to authenticated
  using (public.is_gestor()) with check (public.is_gestor());

create policy oc_itens_select on public.oc_itens for select to authenticated
  using (exists (select 1 from public.ordens_compra o where o.id = oc_id));      -- herda a RLS da OC
create policy oc_itens_write on public.oc_itens for all to authenticated
  using (public.is_gestor()) with check (public.is_gestor());

create policy oc_pag_select on public.oc_pagamentos for select to authenticated
  using (exists (select 1 from public.ordens_compra o where o.id = oc_id));
create policy oc_pag_write on public.oc_pagamentos for all to authenticated
  using (public.is_gestor()) with check (public.is_gestor());

-- assinaturas: leitura junto com a OC; gravação só pela função assinar_oc
create policy oc_ass_select on public.oc_assinaturas for select to authenticated
  using (exists (select 1 from public.ordens_compra o where o.id = oc_id));

revoke all on public.ordens_compra, public.oc_itens, public.oc_pagamentos, public.oc_assinaturas from anon;
revoke insert, update, delete on public.oc_assinaturas from authenticated;
revoke execute on function public.assinar_oc(uuid, text, text, text), public.revogar_assinaturas_oc(uuid), public.oc_conteudo_hash(uuid) from public, anon;
grant execute on function public.assinar_oc(uuid, text, text, text), public.revogar_assinaturas_oc(uuid), public.oc_conteudo_hash(uuid) to authenticated;


-- ---------------------------------------------------------------- Storage: comprovantes em obras/{obra}/oc/...
-- Pasta "oc" fica fora do alcance do colaborador: só gestor envia; leitura por quem vê o pagamento (gestor / cliente).
drop policy if exists "obras: leitura por quem acessa a obra" on storage.objects;
create policy "obras: leitura por quem acessa a obra" on storage.objects for select to authenticated
  using (bucket_id = 'obras' and public.can_access_obra(public.try_uuid((storage.foldername(name))[1]))
         and case when (storage.foldername(name))[2] = 'oc'
                  then exists (select 1 from public.oc_pagamentos p where p.comprovante_path = name)   -- RLS de oc_pagamentos filtra
                  else (public.is_staff()
                        or exists (select 1 from public.obra_fotos f where f.storage_path = name)
                        or exists (select 1 from public.documentos d where d.storage_path = name)
                        or (storage.foldername(name))[2] = 'capa') end);
drop policy if exists "obras: upload por quem edita a obra" on storage.objects;
create policy "obras: upload por quem edita a obra" on storage.objects for insert to authenticated
  with check (bucket_id = 'obras' and public.can_edit_obra(public.try_uuid((storage.foldername(name))[1]))
              and ((storage.foldername(name))[2] is distinct from 'oc' or public.is_gestor()));

-- auditoria
drop trigger if exists ordens_compra_audit on public.ordens_compra;
create trigger ordens_compra_audit after insert or update or delete on public.ordens_compra
  for each row execute function public.tg_audit();
drop trigger if exists oc_pagamentos_audit on public.oc_pagamentos;
create trigger oc_pagamentos_audit after insert or update or delete on public.oc_pagamentos
  for each row execute function public.tg_audit();
drop trigger if exists oc_assinaturas_audit on public.oc_assinaturas;
create trigger oc_assinaturas_audit after insert or update or delete on public.oc_assinaturas
  for each row execute function public.tg_audit();
