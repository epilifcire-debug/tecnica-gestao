-- GERADO por scripts/gerar-schema.mjs a partir de supabase/SETUP_COMPLETO.sql. Não editar à mão.
-- =====================================================================
-- TÉCNICA ENGENHARIA — SETUP COMPLETO DO BANCO (v2.4.0)
-- Cole TUDO no Supabase → SQL Editor → Run (projeto novo, vazio).
-- Junta as 11 migrations de supabase/migrations/, na ordem.
-- Banco já criado antes? Rode só os arquivos de sql/ que ainda não rodou.
-- =====================================================================

-- >>>>> 20261119000100_base_auth_perfis.sql
-- =====================================================================
-- TÉCNICA ENGENHARIA — GESTÃO DE OBRAS
-- 0001 · Base: extensões, enums, perfis, papéis e funções de autorização
-- =====================================================================
-- Papéis:
--   admin_master  → controle total (protegido contra remoção/rebaixamento)
--   administrador → operação completa, sem poder sobre o Admin Master
--   colaborador   → acesso às obras em que é membro/responsável
--   cliente       → Portal do Cliente (somente leitura das próprias obras)
-- =====================================================================


-- ---------------------------------------------------------------------
-- ENUMS
-- ---------------------------------------------------------------------
do $$ begin
  create type tecnica.app_role as enum ('admin_master','administrador','colaborador','cliente');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- Utilitário: updated_at
-- ---------------------------------------------------------------------
create or replace function tecnica.tg_set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- CLIENTES (criada aqui porque perfis de "cliente" apontam para ela)
-- ---------------------------------------------------------------------
create table if not exists tecnica.clientes (
  id            uuid primary key default gen_random_uuid(),
  tipo_pessoa   text not null default 'PF' check (tipo_pessoa in ('PF','PJ')),
  nome          text not null check (length(trim(nome)) >= 2),
  documento     text,                       -- CPF/CNPJ (somente dígitos)
  email         text,
  telefone      text,
  endereco      text,
  cidade        text,
  uf            char(2),
  observacoes   text,
  ativo         boolean not null default true,
  created_by    uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists clientes_documento_uk on tecnica.clientes (documento) where documento is not null and documento <> '';
create index if not exists clientes_nome_idx on tecnica.clientes (lower(nome));
create trigger clientes_updated_at before update on tecnica.clientes
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- PERFIS (1:1 com tecnica_auth.users)
-- ---------------------------------------------------------------------
create table if not exists tecnica.profiles (
  id          uuid primary key references tecnica_auth.users(id) on delete cascade,
  nome        text not null default '',
  email       text not null,
  telefone    text,
  cargo       text,                         -- ex.: "Eng. Civil", "Mestre de obras"
  avatar_url  text,
  ativo       boolean not null default true,
  cliente_id  uuid references tecnica.clientes(id) on delete set null, -- vínculo do perfil "cliente"
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists profiles_email_uk on tecnica.profiles (lower(email));
create trigger profiles_updated_at before update on tecnica.profiles
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- PAPÉIS (tabela separada: o usuário nunca altera o próprio papel)
-- Um papel por usuário.
-- ---------------------------------------------------------------------
create table if not exists tecnica.user_roles (
  user_id     uuid primary key references tecnica_auth.users(id) on delete cascade,
  role        tecnica.app_role not null default 'colaborador',
  updated_at  timestamptz not null default now(),
  updated_by  uuid references tecnica_auth.users(id) on delete set null
);
create index if not exists user_roles_role_idx on tecnica.user_roles (role);

-- ---------------------------------------------------------------------
-- FUNÇÕES DE AUTORIZAÇÃO
-- SECURITY DEFINER apenas para ler papel/status sem recursão de RLS.
-- search_path vazio + nomes qualificados.
-- Usuário INATIVO → papel nulo → todas as policies negam.
-- ---------------------------------------------------------------------
create or replace function tecnica.current_app_role()
returns tecnica.app_role
language sql stable security definer set search_path = '' as $$
  select r.role
    from tecnica.user_roles r
    join tecnica.profiles p on p.id = r.user_id
   where r.user_id = tecnica_auth.uid()
     and p.ativo = true
$$;

create or replace function tecnica.is_master()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(tecnica.current_app_role() = 'admin_master', false)
$$;

create or replace function tecnica.is_gestor()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(tecnica.current_app_role() in ('admin_master','administrador'), false)
$$;

create or replace function tecnica.is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(tecnica.current_app_role() in ('admin_master','administrador','colaborador'), false)
$$;

create or replace function tecnica.my_cliente_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select p.cliente_id
    from tecnica.profiles p
    join tecnica.user_roles r on r.user_id = p.id
   where p.id = tecnica_auth.uid() and p.ativo = true and r.role = 'cliente'
$$;

-- Conversão segura de texto em uuid (usada nas policies de Storage)
create or replace function tecnica.try_uuid(t text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return t::uuid;
exception when others then
  return null;
end $$;

-- ---------------------------------------------------------------------
-- NOVO USUÁRIO → cria perfil + papel
-- * Primeiro usuário do sistema vira admin_master (bootstrap seguro).
-- * Demais: papel vem de raw_app_meta_data.role (só o service role
--   consegue gravar app_metadata — o cliente não consegue forjar).
-- * Padrão: colaborador.
-- ---------------------------------------------------------------------
create or replace function tecnica.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role tecnica.app_role;
  v_meta_role text := new.raw_app_meta_data ->> 'role';
  v_cliente uuid := tecnica.try_uuid(new.raw_app_meta_data ->> 'cliente_id');
begin
  if not exists (select 1 from tecnica.user_roles where role = 'admin_master') then
    v_role := 'admin_master';
  elsif v_meta_role in ('administrador','colaborador','cliente') then
    v_role := v_meta_role::tecnica.app_role;
  else
    v_role := 'colaborador';
  end if;

  insert into tecnica.profiles (id, nome, email, telefone, cargo, cliente_id)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'nome'), ''), split_part(new.email, '@', 1)),
    lower(new.email),
    nullif(regexp_replace(coalesce(new.raw_user_meta_data ->> 'telefone',''), '\D', '', 'g'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'cargo'), ''),
    case when v_role = 'cliente' then v_cliente end
  )
  on conflict (id) do nothing;

  insert into tecnica.user_roles (user_id, role) values (new.id, v_role)
  on conflict (user_id) do nothing;

  return new;
end $$;

drop trigger if exists on_auth_user_created on tecnica_auth.users;
create trigger on_auth_user_created
  after insert on tecnica_auth.users
  for each row execute function tecnica.handle_new_user();

-- E-mail alterado no Auth → reflete no perfil
create or replace function tecnica.handle_user_email_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email then
    update tecnica.profiles set email = lower(new.email) where id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_email_changed on tecnica_auth.users;
create trigger on_auth_user_email_changed
  after update of email on tecnica_auth.users
  for each row execute function tecnica.handle_user_email_change();

-- ---------------------------------------------------------------------
-- PROTEÇÃO DO ADMIN MASTER
-- * Nunca deixar o sistema sem admin_master ativo.
-- * Só admin_master concede/retira admin_master ou administrador.
-- * Administrador comum não altera dados de um admin_master.
-- (tecnica_auth.uid() nulo = service role / migração: só a regra do "último master" vale)
-- ---------------------------------------------------------------------
create or replace function tecnica.tg_protect_roles()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_caller uuid := tecnica_auth.uid();
  v_caller_role tecnica.app_role;
  v_restantes int;
begin
  if v_caller is not null then
    select role into v_caller_role from tecnica.user_roles where user_id = v_caller;
  end if;

  if tg_op = 'UPDATE' then
    new.updated_at := now();
    new.updated_by := v_caller;
    -- ninguém altera o próprio papel
    if v_caller is not null and new.user_id = v_caller and new.role is distinct from old.role then
      raise exception 'Você não pode alterar o seu próprio perfil de acesso.' using errcode = '42501';
    end if;
    -- papéis administrativos só pelo master
    if v_caller is not null
       and (old.role in ('admin_master','administrador') or new.role in ('admin_master','administrador'))
       and coalesce(v_caller_role::text,'') <> 'admin_master' then
      raise exception 'Somente o Administrador Master pode alterar perfis administrativos.' using errcode = '42501';
    end if;
    -- último master
    if old.role = 'admin_master' and new.role <> 'admin_master' then
      select count(*) into v_restantes
        from tecnica.user_roles r join tecnica.profiles p on p.id = r.user_id
       where r.role = 'admin_master' and p.ativo and r.user_id <> old.user_id;
      if v_restantes = 0 then
        raise exception 'O sistema precisa manter ao menos um Administrador Master ativo.' using errcode = '42501';
      end if;
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if old.role = 'admin_master' then
      select count(*) into v_restantes
        from tecnica.user_roles r join tecnica.profiles p on p.id = r.user_id
       where r.role = 'admin_master' and p.ativo and r.user_id <> old.user_id;
      if v_restantes = 0 then
        raise exception 'O sistema precisa manter ao menos um Administrador Master ativo.' using errcode = '42501';
      end if;
    end if;
    return old;
  end if;
  return new;
end $$;

create trigger user_roles_protect
  before update or delete on tecnica.user_roles
  for each row execute function tecnica.tg_protect_roles();

-- Campos sensíveis do perfil: ativo, cliente_id e email só mudam por gestor;
-- admin_master só é alterado por admin_master; master não pode ser desativado
-- se for o último.
create or replace function tecnica.tg_protect_profiles()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_caller uuid := tecnica_auth.uid();
  v_caller_role tecnica.app_role;
  v_target_role tecnica.app_role;
  v_restantes int;
begin
  if v_caller is null then
    -- service role: aplica só a regra do último master
    null;
  else
    select role into v_caller_role from tecnica.user_roles where user_id = v_caller;
    select role into v_target_role from tecnica.user_roles where user_id = new.id;

    if v_caller_role is null or (v_caller_role not in ('admin_master','administrador') and v_caller <> new.id) then
      raise exception 'Sem permissão para alterar este perfil.' using errcode = '42501';
    end if;

    if v_caller_role not in ('admin_master','administrador') then
      -- usuário comum editando o próprio perfil
      if new.ativo is distinct from old.ativo
         or new.cliente_id is distinct from old.cliente_id
         or (new.email is distinct from old.email
             and new.email is distinct from (select lower(u.email) from tecnica_auth.users u where u.id = new.id)) then
        raise exception 'Você não pode alterar estes campos.' using errcode = '42501';
      end if;
    end if;

    if v_target_role = 'admin_master' and v_caller_role <> 'admin_master' then
      raise exception 'Somente o Administrador Master pode alterar outro Administrador Master.' using errcode = '42501';
    end if;

    if new.id = v_caller and new.ativo = false then
      raise exception 'Você não pode desativar a sua própria conta.' using errcode = '42501';
    end if;
  end if;

  if old.ativo and not new.ativo then
    select role into v_target_role from tecnica.user_roles where user_id = new.id;
    if v_target_role = 'admin_master' then
      select count(*) into v_restantes
        from tecnica.user_roles r join tecnica.profiles p on p.id = r.user_id
       where r.role = 'admin_master' and p.ativo and r.user_id <> new.id;
      if v_restantes = 0 then
        raise exception 'O sistema precisa manter ao menos um Administrador Master ativo.' using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end $$;

create trigger profiles_protect
  before update on tecnica.profiles
  for each row execute function tecnica.tg_protect_profiles();

-- ---------------------------------------------------------------------
-- CONFIGURAÇÕES DA EMPRESA (linha única)
-- Assinatura EFCsys: somente admin_master altera (trigger abaixo).
-- ---------------------------------------------------------------------
create table if not exists tecnica.empresa_config (
  id                   boolean primary key default true check (id),
  razao_social         text not null default 'Técnica Engenharia',
  nome_fantasia        text not null default 'Técnica Engenharia',
  cnpj                 text,
  email                text,
  telefone             text,
  endereco             text,
  cidade               text default 'Aracaju',
  uf                   char(2) default 'SE',
  logo_url             text,
  slogan               text default 'Gestão de Obras',
  rodape_documentos    text,                 -- texto padrão em PDFs (orçamento, RDO)
  assinatura_visivel   boolean not null default true,
  assinatura_texto     text not null default 'by: efcsys',
  assinatura_link      text default 'https://efcsys.com',
  assinatura_logo_url  text,
  updated_at           timestamptz not null default now(),
  updated_by           uuid references tecnica_auth.users(id) on delete set null
);
insert into tecnica.empresa_config (id) values (true) on conflict do nothing;

create or replace function tecnica.tg_empresa_config_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := tecnica_auth.uid();
  if tecnica_auth.uid() is not null and not tecnica.is_master() then
    if new.assinatura_visivel is distinct from old.assinatura_visivel
       or new.assinatura_texto is distinct from old.assinatura_texto
       or new.assinatura_link is distinct from old.assinatura_link
       or new.assinatura_logo_url is distinct from old.assinatura_logo_url then
      raise exception 'Somente o Administrador Master altera a assinatura EFCsys.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger empresa_config_guard
  before update on tecnica.empresa_config
  for each row execute function tecnica.tg_empresa_config_guard();

-- >>>>> 20261119000200_cadastros_obras.sql
-- =====================================================================
-- 0002 · Cadastros (fornecedores, equipe, materiais) e núcleo de Obras
-- =====================================================================

do $$ begin
  create type tecnica.obra_status as enum ('orcamento','planejamento','em_andamento','pausada','concluida','cancelada');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.etapa_status as enum ('nao_iniciada','em_andamento','concluida','atrasada');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.tarefa_status as enum ('pendente','em_andamento','concluida','cancelada');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.prioridade as enum ('baixa','media','alta','urgente');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.clima as enum ('ensolarado','nublado','chuvoso','chuva_forte','instavel');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- FORNECEDORES
-- ---------------------------------------------------------------------
create table if not exists tecnica.fornecedores (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null check (length(trim(nome)) >= 2),
  documento   text,
  categoria   text,                       -- ex.: "Cimento", "Elétrica", "Locação"
  contato     text,
  telefone    text,
  email       text,
  endereco    text,
  observacoes text,
  ativo       boolean not null default true,
  created_by  uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists fornecedores_documento_uk on tecnica.fornecedores (documento) where documento is not null and documento <> '';
create trigger fornecedores_updated_at before update on tecnica.fornecedores
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- EQUIPE / FUNCIONÁRIOS (podem ou não ter login)
-- ---------------------------------------------------------------------
create table if not exists tecnica.funcionarios (
  id            uuid primary key default gen_random_uuid(),
  nome          text not null check (length(trim(nome)) >= 2),
  funcao        text not null default 'Servente',   -- Pedreiro, Eletricista, Engenheiro…
  cpf           text,
  telefone      text,
  email         text,
  diaria        numeric(12,2) check (diaria is null or diaria >= 0),
  data_admissao date,
  user_id       uuid unique references tecnica.profiles(id) on delete set null, -- se tiver acesso ao sistema
  ativo         boolean not null default true,
  observacoes   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists funcionarios_cpf_uk on tecnica.funcionarios (cpf) where cpf is not null and cpf <> '';
create trigger funcionarios_updated_at before update on tecnica.funcionarios
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- MATERIAIS (estoque)
-- ---------------------------------------------------------------------
create table if not exists tecnica.materiais (
  id              uuid primary key default gen_random_uuid(),
  nome            text not null check (length(trim(nome)) >= 2),
  unidade         text not null default 'un',      -- un, m², m³, kg, saco, m…
  categoria       text,
  estoque_atual   numeric(14,3) not null default 0,
  estoque_minimo  numeric(14,3) not null default 0 check (estoque_minimo >= 0),
  custo_unitario  numeric(12,2) check (custo_unitario is null or custo_unitario >= 0),
  fornecedor_id   uuid references tecnica.fornecedores(id) on delete set null,
  ativo           boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists materiais_nome_uk on tecnica.materiais (lower(nome), unidade);
create trigger materiais_updated_at before update on tecnica.materiais
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- OBRAS
-- ---------------------------------------------------------------------
create table if not exists tecnica.obras (
  id                uuid primary key default gen_random_uuid(),
  codigo            bigint generated always as identity unique,
  nome              text not null check (length(trim(nome)) >= 2),
  cliente_id        uuid references tecnica.clientes(id) on delete restrict,
  responsavel_id    uuid references tecnica.profiles(id) on delete set null,   -- engenheiro responsável
  tipo              text not null default 'Residencial',                  -- Residencial, Comercial, Reforma…
  status            tecnica.obra_status not null default 'planejamento',
  endereco          text,
  cidade            text,
  uf                char(2),
  area_m2           numeric(12,2) check (area_m2 is null or area_m2 > 0),
  data_inicio       date,
  previsao_termino  date,
  data_conclusao    date,
  valor_contratado  numeric(14,2) not null default 0 check (valor_contratado >= 0),
  progresso         numeric(5,2) not null default 0 check (progresso between 0 and 100),
  capa_path         text,              -- caminho no bucket "obras"
  descricao         text,
  created_by        uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint obras_datas_ck check (previsao_termino is null or data_inicio is null or previsao_termino >= data_inicio)
);
create index if not exists obras_cliente_idx on tecnica.obras (cliente_id);
create index if not exists obras_status_idx on tecnica.obras (status);
create index if not exists obras_responsavel_idx on tecnica.obras (responsavel_id);
create trigger obras_updated_at before update on tecnica.obras
  for each row execute function tecnica.tg_set_updated_at();

-- Usuários com acesso à obra (colaboradores)
create table if not exists tecnica.obra_usuarios (
  obra_id    uuid not null references tecnica.obras(id) on delete cascade,
  user_id    uuid not null references tecnica.profiles(id) on delete cascade,
  papel      text not null default 'membro',     -- membro, encarregado, fiscal
  created_at timestamptz not null default now(),
  primary key (obra_id, user_id)
);
create index if not exists obra_usuarios_user_idx on tecnica.obra_usuarios (user_id);

-- Equipe alocada (funcionários, com ou sem login)
create table if not exists tecnica.obra_equipe (
  obra_id        uuid not null references tecnica.obras(id) on delete cascade,
  funcionario_id uuid not null references tecnica.funcionarios(id) on delete cascade,
  funcao_na_obra text,
  inicio         date,
  fim            date,
  created_at     timestamptz not null default now(),
  primary key (obra_id, funcionario_id)
);

-- ---------------------------------------------------------------------
-- Funções de acesso por obra (dependem de obras/obra_usuarios)
-- ---------------------------------------------------------------------
create or replace function tecnica.can_access_obra(p_obra uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case tecnica.current_app_role()
    when 'admin_master'  then true
    when 'administrador' then true
    when 'colaborador'   then exists (
        select 1 from tecnica.obras o
         where o.id = p_obra
           and (o.responsavel_id = tecnica_auth.uid()
                or exists (select 1 from tecnica.obra_usuarios u where u.obra_id = o.id and u.user_id = tecnica_auth.uid())))
    when 'cliente'       then exists (
        select 1 from tecnica.obras o
         where o.id = p_obra and o.cliente_id is not null and o.cliente_id = tecnica.my_cliente_id())
    else false
  end
$$;

-- Edição do conteúdo operacional da obra (RDO, fotos, tarefas, etapas…)
create or replace function tecnica.can_edit_obra(p_obra uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select tecnica.is_gestor()
      or (tecnica.current_app_role() = 'colaborador' and tecnica.can_access_obra(p_obra))
$$;

-- ---------------------------------------------------------------------
-- CRONOGRAMA (etapas)
-- progresso da obra = média ponderada (peso) do percentual das etapas
-- ---------------------------------------------------------------------
create table if not exists tecnica.obra_etapas (
  id               uuid primary key default gen_random_uuid(),
  obra_id          uuid not null references tecnica.obras(id) on delete cascade,
  nome             text not null,
  ordem            int not null default 0,
  peso             numeric(6,2) not null default 1 check (peso > 0),
  inicio_previsto  date,
  fim_previsto     date,
  inicio_real      date,
  fim_real         date,
  percentual       numeric(5,2) not null default 0 check (percentual between 0 and 100),
  status           tecnica.etapa_status not null default 'nao_iniciada',
  observacoes      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists obra_etapas_obra_idx on tecnica.obra_etapas (obra_id, ordem);
create trigger obra_etapas_updated_at before update on tecnica.obra_etapas
  for each row execute function tecnica.tg_set_updated_at();

create or replace function tecnica.tg_etapa_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.percentual >= 100 then
    new.status := 'concluida';
    new.fim_real := coalesce(new.fim_real, current_date);
  elsif new.percentual > 0 then
    new.status := case when new.fim_previsto is not null and new.fim_previsto < current_date then 'atrasada' else 'em_andamento' end;
    new.inicio_real := coalesce(new.inicio_real, current_date);
  else
    new.status := case when new.inicio_previsto is not null and new.inicio_previsto < current_date then 'atrasada' else 'nao_iniciada' end;
  end if;
  return new;
end $$;
create trigger obra_etapas_status before insert or update of percentual, fim_previsto, inicio_previsto on tecnica.obra_etapas
  for each row execute function tecnica.tg_etapa_status();

create or replace function tecnica.recalcular_progresso_obra(p_obra uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update tecnica.obras o
     set progresso = coalesce((
           select round(sum(e.percentual * e.peso) / nullif(sum(e.peso),0), 2)
             from tecnica.obra_etapas e where e.obra_id = p_obra), 0)
   where o.id = p_obra;
end $$;
revoke execute on function tecnica.recalcular_progresso_obra(uuid) from public, tecnica_anon, tecnica_autenticado;

create or replace function tecnica.tg_etapas_progresso()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform tecnica.recalcular_progresso_obra(coalesce(new.obra_id, old.obra_id));
  if tg_op = 'UPDATE' and new.obra_id is distinct from old.obra_id then
    perform tecnica.recalcular_progresso_obra(old.obra_id);
  end if;
  return null;
end $$;
create trigger obra_etapas_progresso after insert or update or delete on tecnica.obra_etapas
  for each row execute function tecnica.tg_etapas_progresso();

-- ---------------------------------------------------------------------
-- RDO — Relatório Diário de Obra (um por obra/dia)
-- ---------------------------------------------------------------------
create table if not exists tecnica.rdos (
  id                  uuid primary key default gen_random_uuid(),
  obra_id             uuid not null references tecnica.obras(id) on delete cascade,
  data                date not null default current_date,
  clima_manha         tecnica.clima,
  clima_tarde         tecnica.clima,
  equipe              text,            -- "2 Pedreiros, 1 Servente, 1 Eletricista"
  efetivo_total       int check (efetivo_total is null or efetivo_total >= 0),
  servicos_executados text,
  ocorrencias         text,
  observacoes         text,
  visivel_cliente     boolean not null default true,
  autor_id            uuid references tecnica.profiles(id) on delete set null default tecnica_auth.uid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (obra_id, data)
);
create index if not exists rdos_obra_data_idx on tecnica.rdos (obra_id, data desc);
create trigger rdos_updated_at before update on tecnica.rdos
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- FOTOS DA OBRA (arquivo no bucket privado "obras": {obra_id}/fotos/…)
-- ---------------------------------------------------------------------
create table if not exists tecnica.obra_fotos (
  id               uuid primary key default gen_random_uuid(),
  obra_id          uuid not null references tecnica.obras(id) on delete cascade,
  rdo_id           uuid references tecnica.rdos(id) on delete set null,
  storage_path     text not null unique,
  legenda          text,
  data             date not null default current_date,
  visivel_cliente  boolean not null default true,
  autor_id         uuid references tecnica.profiles(id) on delete set null default tecnica_auth.uid(),
  created_at       timestamptz not null default now(),
  constraint obra_fotos_path_ck check (storage_path like obra_id::text || '/%')
);
create index if not exists obra_fotos_obra_idx on tecnica.obra_fotos (obra_id, data desc);

-- ---------------------------------------------------------------------
-- DOCUMENTOS (contratos digitalizados, projetos, ARTs, alvarás…)
-- obra_id nulo = documento geral da empresa (só staff)
-- ---------------------------------------------------------------------
create table if not exists tecnica.documentos (
  id               uuid primary key default gen_random_uuid(),
  obra_id          uuid references tecnica.obras(id) on delete cascade,
  nome             text not null,
  categoria        text not null default 'Outros',  -- Projeto, Contrato, ART, Alvará, Nota fiscal, Outros
  storage_path     text not null unique,
  mime_type        text,
  tamanho_bytes    bigint check (tamanho_bytes is null or tamanho_bytes >= 0),
  visivel_cliente  boolean not null default false,
  autor_id         uuid references tecnica.profiles(id) on delete set null default tecnica_auth.uid(),
  created_at       timestamptz not null default now()
);
create index if not exists documentos_obra_idx on tecnica.documentos (obra_id, created_at desc);

-- ---------------------------------------------------------------------
-- TAREFAS
-- ---------------------------------------------------------------------
create table if not exists tecnica.tarefas (
  id              uuid primary key default gen_random_uuid(),
  obra_id         uuid references tecnica.obras(id) on delete cascade,
  titulo          text not null check (length(trim(titulo)) >= 2),
  descricao       text,
  responsavel_id  uuid references tecnica.profiles(id) on delete set null,
  prazo           date,
  status          tecnica.tarefa_status not null default 'pendente',
  prioridade      tecnica.prioridade not null default 'media',
  concluida_em    timestamptz,
  created_by      uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists tarefas_obra_idx on tecnica.tarefas (obra_id);
create index if not exists tarefas_resp_idx on tecnica.tarefas (responsavel_id, status);
create index if not exists tarefas_prazo_idx on tecnica.tarefas (prazo) where status in ('pendente','em_andamento');
create trigger tarefas_updated_at before update on tecnica.tarefas
  for each row execute function tecnica.tg_set_updated_at();

create or replace function tecnica.tg_tarefa_conclusao()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'concluida' and (tg_op = 'INSERT' or old.status <> 'concluida') then
    new.concluida_em := now();
  elsif new.status <> 'concluida' then
    new.concluida_em := null;
  end if;
  return new;
end $$;
create trigger tarefas_conclusao before insert or update of status on tecnica.tarefas
  for each row execute function tecnica.tg_tarefa_conclusao();

-- >>>>> 20261119000300_comercial_financeiro.sql
-- =====================================================================
-- 0003 · Orçamentos, Contratos, Financeiro, Estoque, Vistorias, Laudos, Agenda
-- =====================================================================

do $$ begin
  create type tecnica.orcamento_status as enum ('rascunho','enviado','aprovado','recusado','expirado');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.contrato_status as enum ('rascunho','vigente','concluido','cancelado');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.lancamento_tipo as enum ('receita','despesa');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.lancamento_status as enum ('pendente','pago','cancelado');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.movimento_tipo as enum ('entrada','saida','ajuste');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.vistoria_status as enum ('agendada','realizada','cancelada');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.laudo_status as enum ('em_elaboracao','em_revisao','concluido','entregue');
exception when duplicate_object then null; end $$;
do $$ begin
  create type tecnica.compromisso_tipo as enum ('visita_tecnica','reuniao','vistoria','entrega','acompanhamento','apresentacao','outro');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- ORÇAMENTOS
-- ---------------------------------------------------------------------
create table if not exists tecnica.orcamentos (
  id             uuid primary key default gen_random_uuid(),
  numero         bigint generated always as identity unique,   -- exibido como 00034
  cliente_id     uuid not null references tecnica.clientes(id) on delete restrict,
  obra_id        uuid references tecnica.obras(id) on delete set null,
  titulo         text not null,
  status         tecnica.orcamento_status not null default 'rascunho',
  data_emissao   date not null default current_date,
  validade       date,
  subtotal       numeric(14,2) not null default 0,
  desconto       numeric(14,2) not null default 0 check (desconto >= 0),
  total          numeric(14,2) not null default 0,
  condicoes      text,          -- forma de pagamento, prazo de execução…
  observacoes    text,
  enviado_em     timestamptz,
  aprovado_em    timestamptz,
  aprovado_por   uuid references tecnica_auth.users(id) on delete set null,
  created_by     uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint orcamentos_validade_ck check (validade is null or validade >= data_emissao)
);
create index if not exists orcamentos_cliente_idx on tecnica.orcamentos (cliente_id);
create index if not exists orcamentos_status_idx on tecnica.orcamentos (status);
create trigger orcamentos_updated_at before update on tecnica.orcamentos
  for each row execute function tecnica.tg_set_updated_at();

create table if not exists tecnica.orcamento_itens (
  id              uuid primary key default gen_random_uuid(),
  orcamento_id    uuid not null references tecnica.orcamentos(id) on delete cascade,
  ordem           int not null default 0,
  descricao       text not null,
  unidade         text not null default 'un',
  quantidade      numeric(14,3) not null default 1 check (quantidade > 0),
  valor_unitario  numeric(14,2) not null default 0 check (valor_unitario >= 0),
  subtotal        numeric(14,2) generated always as (round(quantidade * valor_unitario, 2)) stored,
  created_at      timestamptz not null default now()
);
create index if not exists orcamento_itens_orc_idx on tecnica.orcamento_itens (orcamento_id, ordem);

-- Totais sempre calculados no banco
create or replace function tecnica.recalcular_orcamento(p_orc uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update tecnica.orcamentos o
     set subtotal = coalesce((select sum(i.subtotal) from tecnica.orcamento_itens i where i.orcamento_id = p_orc), 0),
         total    = greatest(coalesce((select sum(i.subtotal) from tecnica.orcamento_itens i where i.orcamento_id = p_orc), 0) - o.desconto, 0)
   where o.id = p_orc;
end $$;
revoke execute on function tecnica.recalcular_orcamento(uuid) from public, tecnica_anon, tecnica_autenticado;

create or replace function tecnica.tg_orc_itens_total()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform tecnica.recalcular_orcamento(coalesce(new.orcamento_id, old.orcamento_id));
  return null;
end $$;
create trigger orcamento_itens_total after insert or update or delete on tecnica.orcamento_itens
  for each row execute function tecnica.tg_orc_itens_total();

create or replace function tecnica.tg_orc_desconto()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.total := greatest(new.subtotal - new.desconto, 0);
  if new.status = 'enviado' and (tg_op = 'INSERT' or old.status <> 'enviado') then
    new.enviado_em := coalesce(new.enviado_em, now());
  end if;
  return new;
end $$;
create trigger orcamentos_desconto before insert or update of desconto, subtotal, status on tecnica.orcamentos
  for each row execute function tecnica.tg_orc_desconto();

-- Orçamento aprovado/recusado fica bloqueado para edição de itens
create or replace function tecnica.tg_orc_itens_lock()
returns trigger language plpgsql set search_path = '' as $$
declare v_status tecnica.orcamento_status;
begin
  select status into v_status from tecnica.orcamentos where id = coalesce(new.orcamento_id, old.orcamento_id);
  if v_status in ('aprovado','recusado') then
    raise exception 'Orçamento % não pode mais ser alterado.', v_status using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger orcamento_itens_lock before insert or update or delete on tecnica.orcamento_itens
  for each row execute function tecnica.tg_orc_itens_lock();

-- ---------------------------------------------------------------------
-- CONTRATOS
-- ---------------------------------------------------------------------
create table if not exists tecnica.contratos (
  id               uuid primary key default gen_random_uuid(),
  numero           bigint generated always as identity unique,
  cliente_id       uuid not null references tecnica.clientes(id) on delete restrict,
  obra_id          uuid references tecnica.obras(id) on delete set null,
  orcamento_id     uuid references tecnica.orcamentos(id) on delete set null,
  objeto           text not null,
  valor            numeric(14,2) not null default 0 check (valor >= 0),
  data_assinatura  date,
  inicio_vigencia  date,
  fim_vigencia     date,
  status           tecnica.contrato_status not null default 'rascunho',
  storage_path     text,          -- PDF assinado (bucket "documentos")
  observacoes      text,
  created_by       uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists contratos_cliente_idx on tecnica.contratos (cliente_id);
create trigger contratos_updated_at before update on tecnica.contratos
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- FINANCEIRO — lançamentos (receitas e despesas)
-- Recebido  = receitas pagas · Gastos = despesas pagas
-- A receber = receitas pendentes · A pagar = despesas pendentes
-- ---------------------------------------------------------------------
create table if not exists tecnica.lancamentos (
  id               uuid primary key default gen_random_uuid(),
  tipo             tecnica.lancamento_tipo not null,
  status           tecnica.lancamento_status not null default 'pendente',
  descricao        text not null,
  categoria        text not null default 'Geral',  -- Mão de obra, Material, Medição, Sinal…
  valor            numeric(14,2) not null check (valor > 0),
  vencimento       date not null default current_date,
  pago_em          date,
  forma_pagamento  text,                           -- PIX, Boleto, Transferência…
  obra_id          uuid references tecnica.obras(id) on delete set null,
  cliente_id       uuid references tecnica.clientes(id) on delete set null,
  fornecedor_id    uuid references tecnica.fornecedores(id) on delete set null,
  contrato_id      uuid references tecnica.contratos(id) on delete set null,
  parcela          int check (parcela is null or parcela > 0),
  total_parcelas   int check (total_parcelas is null or total_parcelas > 0),
  observacoes      text,
  comprovante_path text,
  created_by       uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint lanc_pago_ck check ((status = 'pago') = (pago_em is not null))
);
create index if not exists lanc_tipo_status_idx on tecnica.lancamentos (tipo, status);
create index if not exists lanc_pago_em_idx on tecnica.lancamentos (pago_em) where status = 'pago';
create index if not exists lanc_venc_idx on tecnica.lancamentos (vencimento) where status = 'pendente';
create index if not exists lanc_obra_idx on tecnica.lancamentos (obra_id);
create trigger lancamentos_updated_at before update on tecnica.lancamentos
  for each row execute function tecnica.tg_set_updated_at();

-- Coerência status × data de pagamento
create or replace function tecnica.tg_lanc_pagamento()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'pago' and new.pago_em is null then
    new.pago_em := current_date;
  elsif new.status <> 'pago' then
    new.pago_em := null;
  end if;
  return new;
end $$;
create trigger lancamentos_pagamento before insert or update of status, pago_em on tecnica.lancamentos
  for each row execute function tecnica.tg_lanc_pagamento();

-- ---------------------------------------------------------------------
-- ESTOQUE — movimentações (atualizam materiais.estoque_atual)
-- ---------------------------------------------------------------------
create table if not exists tecnica.material_movimentos (
  id           uuid primary key default gen_random_uuid(),
  material_id  uuid not null references tecnica.materiais(id) on delete cascade,
  obra_id      uuid references tecnica.obras(id) on delete set null,
  tipo         tecnica.movimento_tipo not null,
  quantidade   numeric(14,3) not null check (quantidade <> 0),
  custo_unitario numeric(12,2),
  observacao   text,
  autor_id     uuid references tecnica.profiles(id) on delete set null default tecnica_auth.uid(),
  created_at   timestamptz not null default now(),
  constraint mov_qtd_ck check (tipo = 'ajuste' or quantidade > 0)
);
create index if not exists mov_material_idx on tecnica.material_movimentos (material_id, created_at desc);

create or replace function tecnica.tg_movimento_estoque()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_delta numeric;
begin
  if tg_op = 'INSERT' then
    v_delta := case new.tipo when 'entrada' then new.quantidade when 'saida' then -new.quantidade else new.quantidade end;
    update tecnica.materiais set estoque_atual = estoque_atual + v_delta where id = new.material_id;
    if (select estoque_atual from tecnica.materiais where id = new.material_id) < 0 then
      raise exception 'Estoque insuficiente para esta saída.' using errcode = '23514';
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    v_delta := case old.tipo when 'entrada' then -old.quantidade when 'saida' then old.quantidade else -old.quantidade end;
    update tecnica.materiais set estoque_atual = estoque_atual + v_delta where id = old.material_id;
    return old;
  end if;
  return null;
end $$;
create trigger material_movimentos_estoque after insert or delete on tecnica.material_movimentos
  for each row execute function tecnica.tg_movimento_estoque();

-- Movimentos são imutáveis (corrige-se com novo movimento ou exclusão pelo gestor)
create or replace function tecnica.tg_block_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Registro imutável. Exclua e lance novamente.' using errcode = '42501';
end $$;
create trigger material_movimentos_noupdate before update on tecnica.material_movimentos
  for each row execute function tecnica.tg_block_update();

-- ---------------------------------------------------------------------
-- VISTORIAS
-- ---------------------------------------------------------------------
create table if not exists tecnica.vistorias (
  id              uuid primary key default gen_random_uuid(),
  obra_id         uuid references tecnica.obras(id) on delete set null,
  cliente_id      uuid references tecnica.clientes(id) on delete set null,
  tipo            text not null default 'Vistoria técnica',  -- Entrega de chaves, Cautelar, Recebimento…
  endereco        text,
  data_agendada   timestamptz not null,
  responsavel_id  uuid references tecnica.profiles(id) on delete set null,
  status          tecnica.vistoria_status not null default 'agendada',
  realizada_em    timestamptz,
  checklist       jsonb not null default '[]'::jsonb,         -- [{item, ok, obs}]
  relatorio       text,
  created_by      uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists vistorias_data_idx on tecnica.vistorias (data_agendada);
create trigger vistorias_updated_at before update on tecnica.vistorias
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- LAUDOS
-- ---------------------------------------------------------------------
create table if not exists tecnica.laudos (
  id              uuid primary key default gen_random_uuid(),
  numero          bigint generated always as identity unique,
  obra_id         uuid references tecnica.obras(id) on delete set null,
  cliente_id      uuid references tecnica.clientes(id) on delete set null,
  vistoria_id     uuid references tecnica.vistorias(id) on delete set null,
  tipo            text not null default 'Laudo de inspeção predial', -- Laudo elétrico, Parecer técnico…
  titulo          text not null,
  status          tecnica.laudo_status not null default 'em_elaboracao',
  responsavel_id  uuid references tecnica.profiles(id) on delete set null,
  art_numero      text,
  data_emissao    date,
  prazo_entrega   date,
  conteudo        text,
  conclusao       text,
  storage_path    text,
  visivel_cliente boolean not null default false,
  created_by      uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists laudos_status_idx on tecnica.laudos (status);
create trigger laudos_updated_at before update on tecnica.laudos
  for each row execute function tecnica.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- AGENDA / COMPROMISSOS
-- ---------------------------------------------------------------------
create table if not exists tecnica.compromissos (
  id              uuid primary key default gen_random_uuid(),
  titulo          text not null,
  tipo            tecnica.compromisso_tipo not null default 'outro',
  inicio          timestamptz not null,
  fim             timestamptz,
  dia_inteiro     boolean not null default false,
  local           text,
  obra_id         uuid references tecnica.obras(id) on delete cascade,
  cliente_id      uuid references tecnica.clientes(id) on delete set null,
  responsavel_id  uuid references tecnica.profiles(id) on delete set null default tecnica_auth.uid(),
  observacoes     text,
  concluido       boolean not null default false,
  created_by      uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint compromissos_fim_ck check (fim is null or fim >= inicio)
);
create index if not exists compromissos_inicio_idx on tecnica.compromissos (inicio);
create trigger compromissos_updated_at before update on tecnica.compromissos
  for each row execute function tecnica.tg_set_updated_at();

-- >>>>> 20261119000400_rls.sql
-- =====================================================================
-- 0004 · Row Level Security — menor privilégio por papel
-- Nenhuma policy "true" em operação sensível. Usuário inativo = sem acesso.
-- =====================================================================

-- Auxiliar: o usuário alvo é da equipe interna? (sem expor user_roles via RLS)
create or replace function tecnica.is_staff_user(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from tecnica.user_roles r where r.user_id = p_user and r.role <> 'cliente')
$$;

-- Clientes visíveis ao colaborador: só os das obras que ele acessa
create or replace function tecnica.colaborador_ve_cliente(p_cliente uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select tecnica.current_app_role() = 'colaborador' and exists (
    select 1 from tecnica.obras o
     where o.cliente_id = p_cliente
       and (o.responsavel_id = tecnica_auth.uid()
            or exists (select 1 from tecnica.obra_usuarios u where u.obra_id = o.id and u.user_id = tecnica_auth.uid())))
$$;

-- Anônimo não lê nada do schema público
revoke all on all tables in schema tecnica from tecnica_anon;
revoke all on all sequences in schema tecnica from tecnica_anon;
alter default privileges in schema tecnica revoke all on tables from tecnica_anon;

-- Habilita RLS em todas as tabelas de negócio
do $$
declare t text;
begin
  foreach t in array array[
    'clientes','profiles','user_roles','empresa_config','fornecedores','funcionarios','materiais',
    'obras','obra_usuarios','obra_equipe','obra_etapas','rdos','obra_fotos','documentos','tarefas',
    'orcamentos','orcamento_itens','contratos','lancamentos','material_movimentos',
    'vistorias','laudos','compromissos']
  loop
    execute format('alter table tecnica.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- PERFIS
create policy profiles_select on tecnica.profiles for select to tecnica_autenticado
  using (id = tecnica_auth.uid() or tecnica.is_gestor() or (tecnica.is_staff() and tecnica.is_staff_user(id)));
create policy profiles_update on tecnica.profiles for update to tecnica_autenticado
  using (id = tecnica_auth.uid() or tecnica.is_gestor())
  with check (id = tecnica_auth.uid() or tecnica.is_gestor());
-- insert/delete: somente via trigger de auth / service role

-- ---------------------------------------------------------------- PAPÉIS
create policy user_roles_select on tecnica.user_roles for select to tecnica_autenticado
  using (user_id = tecnica_auth.uid() or tecnica.is_gestor());
create policy user_roles_update on tecnica.user_roles for update to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());
-- regras finas (master, auto-alteração) no trigger tg_protect_roles

-- ---------------------------------------------------------------- EMPRESA
create policy empresa_select on tecnica.empresa_config for select to tecnica_autenticado
  using (tecnica.current_app_role() is not null);
create policy empresa_update on tecnica.empresa_config for update to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());

-- ---------------------------------------------------------------- CLIENTES
create policy clientes_select on tecnica.clientes for select to tecnica_autenticado
  using (tecnica.is_gestor() or tecnica.colaborador_ve_cliente(id) or id = tecnica.my_cliente_id());
create policy clientes_insert on tecnica.clientes for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy clientes_update on tecnica.clientes for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy clientes_delete on tecnica.clientes for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- FORNECEDORES / EQUIPE / MATERIAIS
create policy fornecedores_select on tecnica.fornecedores for select to tecnica_autenticado using (tecnica.is_staff());
create policy fornecedores_insert on tecnica.fornecedores for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy fornecedores_update on tecnica.fornecedores for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy fornecedores_delete on tecnica.fornecedores for delete to tecnica_autenticado using (tecnica.is_gestor());

create policy funcionarios_select on tecnica.funcionarios for select to tecnica_autenticado using (tecnica.is_staff());
create policy funcionarios_insert on tecnica.funcionarios for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy funcionarios_update on tecnica.funcionarios for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy funcionarios_delete on tecnica.funcionarios for delete to tecnica_autenticado using (tecnica.is_gestor());

create policy materiais_select on tecnica.materiais for select to tecnica_autenticado using (tecnica.is_staff());
create policy materiais_insert on tecnica.materiais for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy materiais_update on tecnica.materiais for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy materiais_delete on tecnica.materiais for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- OBRAS
create policy obras_select on tecnica.obras for select to tecnica_autenticado using (tecnica.can_access_obra(id));
create policy obras_insert on tecnica.obras for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy obras_update on tecnica.obras for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy obras_delete on tecnica.obras for delete to tecnica_autenticado using (tecnica.is_gestor());

create policy obra_usuarios_select on tecnica.obra_usuarios for select to tecnica_autenticado
  using (tecnica.is_staff() and tecnica.can_access_obra(obra_id));
create policy obra_usuarios_write on tecnica.obra_usuarios for all to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());

create policy obra_equipe_select on tecnica.obra_equipe for select to tecnica_autenticado
  using (tecnica.is_staff() and tecnica.can_access_obra(obra_id));
create policy obra_equipe_write on tecnica.obra_equipe for all to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());

create policy etapas_select on tecnica.obra_etapas for select to tecnica_autenticado using (tecnica.can_access_obra(obra_id));
create policy etapas_insert on tecnica.obra_etapas for insert to tecnica_autenticado with check (tecnica.can_edit_obra(obra_id));
create policy etapas_update on tecnica.obra_etapas for update to tecnica_autenticado
  using (tecnica.can_edit_obra(obra_id)) with check (tecnica.can_edit_obra(obra_id));
create policy etapas_delete on tecnica.obra_etapas for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- RDO
create policy rdos_select on tecnica.rdos for select to tecnica_autenticado
  using (tecnica.can_access_obra(obra_id) and (tecnica.is_staff() or visivel_cliente));
create policy rdos_insert on tecnica.rdos for insert to tecnica_autenticado
  with check (tecnica.can_edit_obra(obra_id) and autor_id = tecnica_auth.uid());
create policy rdos_update on tecnica.rdos for update to tecnica_autenticado
  using (tecnica.is_gestor() or (autor_id = tecnica_auth.uid() and tecnica.can_edit_obra(obra_id)))
  with check (tecnica.can_edit_obra(obra_id));
create policy rdos_delete on tecnica.rdos for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- FOTOS
create policy fotos_select on tecnica.obra_fotos for select to tecnica_autenticado
  using (tecnica.can_access_obra(obra_id) and (tecnica.is_staff() or visivel_cliente));
create policy fotos_insert on tecnica.obra_fotos for insert to tecnica_autenticado
  with check (tecnica.can_edit_obra(obra_id) and autor_id = tecnica_auth.uid());
create policy fotos_update on tecnica.obra_fotos for update to tecnica_autenticado
  using (tecnica.is_gestor() or (autor_id = tecnica_auth.uid() and tecnica.can_edit_obra(obra_id)))
  with check (tecnica.can_edit_obra(obra_id));
create policy fotos_delete on tecnica.obra_fotos for delete to tecnica_autenticado
  using (tecnica.is_gestor() or (autor_id = tecnica_auth.uid() and tecnica.can_edit_obra(obra_id)));

-- ---------------------------------------------------------------- DOCUMENTOS
create policy documentos_select on tecnica.documentos for select to tecnica_autenticado
  using ((obra_id is null and tecnica.is_staff())
      or (obra_id is not null and tecnica.can_access_obra(obra_id) and (tecnica.is_staff() or visivel_cliente)));
create policy documentos_insert on tecnica.documentos for insert to tecnica_autenticado
  with check (autor_id = tecnica_auth.uid() and ((obra_id is null and tecnica.is_gestor()) or (obra_id is not null and tecnica.can_edit_obra(obra_id))));
create policy documentos_update on tecnica.documentos for update to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy documentos_delete on tecnica.documentos for delete to tecnica_autenticado
  using (tecnica.is_gestor() or (autor_id = tecnica_auth.uid() and obra_id is not null and tecnica.can_edit_obra(obra_id)));

-- ---------------------------------------------------------------- TAREFAS
create policy tarefas_select on tecnica.tarefas for select to tecnica_autenticado
  using (tecnica.is_gestor()
      or (tecnica.current_app_role() = 'colaborador'
          and (responsavel_id = tecnica_auth.uid() or created_by = tecnica_auth.uid() or (obra_id is not null and tecnica.can_access_obra(obra_id)))));
create policy tarefas_insert on tecnica.tarefas for insert to tecnica_autenticado
  with check (tecnica.is_gestor()
      or (tecnica.current_app_role() = 'colaborador' and created_by = tecnica_auth.uid()
          and (obra_id is null or tecnica.can_edit_obra(obra_id))));
create policy tarefas_update on tecnica.tarefas for update to tecnica_autenticado
  using (tecnica.is_gestor() or (tecnica.current_app_role() = 'colaborador' and (responsavel_id = tecnica_auth.uid() or created_by = tecnica_auth.uid())))
  with check (tecnica.is_gestor() or (tecnica.current_app_role() = 'colaborador' and (obra_id is null or tecnica.can_edit_obra(obra_id))));
create policy tarefas_delete on tecnica.tarefas for delete to tecnica_autenticado
  using (tecnica.is_gestor() or (tecnica.current_app_role() = 'colaborador' and created_by = tecnica_auth.uid()));

-- ---------------------------------------------------------------- ORÇAMENTOS
create policy orcamentos_select on tecnica.orcamentos for select to tecnica_autenticado
  using (tecnica.is_gestor() or (cliente_id = tecnica.my_cliente_id() and status <> 'rascunho'));
create policy orcamentos_insert on tecnica.orcamentos for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy orcamentos_update on tecnica.orcamentos for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy orcamentos_delete on tecnica.orcamentos for delete to tecnica_autenticado using (tecnica.is_gestor() and status = 'rascunho');

create policy orc_itens_select on tecnica.orcamento_itens for select to tecnica_autenticado
  using (exists (select 1 from tecnica.orcamentos o where o.id = orcamento_id));  -- herda a RLS de orcamentos
create policy orc_itens_write on tecnica.orcamento_itens for all to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());

-- ---------------------------------------------------------------- CONTRATOS
create policy contratos_select on tecnica.contratos for select to tecnica_autenticado
  using (tecnica.is_gestor() or (cliente_id = tecnica.my_cliente_id() and status <> 'rascunho'));
create policy contratos_insert on tecnica.contratos for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy contratos_update on tecnica.contratos for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy contratos_delete on tecnica.contratos for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- FINANCEIRO
create policy lanc_select on tecnica.lancamentos for select to tecnica_autenticado
  using (tecnica.is_gestor()
      or (tipo = 'receita' and status <> 'cancelado' and cliente_id is not null and cliente_id = tecnica.my_cliente_id()));
create policy lanc_insert on tecnica.lancamentos for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy lanc_update on tecnica.lancamentos for update to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy lanc_delete on tecnica.lancamentos for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- ESTOQUE
create policy mov_select on tecnica.material_movimentos for select to tecnica_autenticado using (tecnica.is_staff());
create policy mov_insert on tecnica.material_movimentos for insert to tecnica_autenticado
  with check (autor_id = tecnica_auth.uid() and (tecnica.is_gestor()
      or (tecnica.current_app_role() = 'colaborador' and tipo = 'saida' and obra_id is not null and tecnica.can_edit_obra(obra_id))));
create policy mov_delete on tecnica.material_movimentos for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- VISTORIAS
create policy vistorias_select on tecnica.vistorias for select to tecnica_autenticado
  using (tecnica.is_gestor()
      or (tecnica.current_app_role() = 'colaborador' and (responsavel_id = tecnica_auth.uid() or (obra_id is not null and tecnica.can_access_obra(obra_id))))
      or (tecnica.current_app_role() = 'cliente' and (cliente_id = tecnica.my_cliente_id() or (obra_id is not null and tecnica.can_access_obra(obra_id)))));
create policy vistorias_insert on tecnica.vistorias for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy vistorias_update on tecnica.vistorias for update to tecnica_autenticado
  using (tecnica.is_gestor() or (tecnica.current_app_role() = 'colaborador' and responsavel_id = tecnica_auth.uid()))
  with check (tecnica.is_gestor() or (tecnica.current_app_role() = 'colaborador' and responsavel_id = tecnica_auth.uid()));
create policy vistorias_delete on tecnica.vistorias for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- LAUDOS
create policy laudos_select on tecnica.laudos for select to tecnica_autenticado
  using (tecnica.is_gestor()
      or (tecnica.current_app_role() = 'colaborador' and (responsavel_id = tecnica_auth.uid() or (obra_id is not null and tecnica.can_access_obra(obra_id))))
      or (tecnica.current_app_role() = 'cliente' and visivel_cliente and status in ('concluido','entregue')
          and (cliente_id = tecnica.my_cliente_id() or (obra_id is not null and tecnica.can_access_obra(obra_id)))));
create policy laudos_insert on tecnica.laudos for insert to tecnica_autenticado with check (tecnica.is_gestor());
create policy laudos_update on tecnica.laudos for update to tecnica_autenticado
  using (tecnica.is_gestor() or (tecnica.current_app_role() = 'colaborador' and responsavel_id = tecnica_auth.uid()))
  with check (tecnica.is_gestor() or (tecnica.current_app_role() = 'colaborador' and responsavel_id = tecnica_auth.uid() and visivel_cliente = false));
create policy laudos_delete on tecnica.laudos for delete to tecnica_autenticado using (tecnica.is_gestor());

-- ---------------------------------------------------------------- AGENDA
create policy compromissos_select on tecnica.compromissos for select to tecnica_autenticado
  using (tecnica.is_gestor()
      or (tecnica.is_staff() and (responsavel_id = tecnica_auth.uid() or created_by = tecnica_auth.uid() or (obra_id is not null and tecnica.can_access_obra(obra_id))))
      or (tecnica.current_app_role() = 'cliente' and cliente_id = tecnica.my_cliente_id()));
create policy compromissos_insert on tecnica.compromissos for insert to tecnica_autenticado
  with check (tecnica.is_gestor() or (tecnica.is_staff() and responsavel_id = tecnica_auth.uid() and created_by = tecnica_auth.uid()));
create policy compromissos_update on tecnica.compromissos for update to tecnica_autenticado
  using (tecnica.is_gestor() or (tecnica.is_staff() and (responsavel_id = tecnica_auth.uid() or created_by = tecnica_auth.uid())))
  with check (tecnica.is_gestor() or (tecnica.is_staff() and responsavel_id = tecnica_auth.uid()));
create policy compromissos_delete on tecnica.compromissos for delete to tecnica_autenticado
  using (tecnica.is_gestor() or (tecnica.is_staff() and created_by = tecnica_auth.uid()));

-- >>>>> 20261119000500_rpc_dashboard.sql
-- =====================================================================
-- 0005 · RPCs — indicadores, relatórios e operações atômicas
-- Indicadores são SECURITY INVOKER: a RLS de quem chama vale.
-- (colaborador não vê financeiro → valores financeiros retornam 0)
-- =====================================================================

-- ---------------------------------------------------------------------
-- dashboard_resumo(início, fim)
-- Compara com o período imediatamente anterior de mesma duração.
-- ---------------------------------------------------------------------
create or replace function tecnica.dashboard_resumo(p_inicio date, p_fim date)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_dias int;
  v_ant_ini date;
  v_ant_fim date;
  r jsonb;
begin
  if p_inicio is null or p_fim is null or p_fim < p_inicio then
    raise exception 'Período inválido.' using errcode = '22023';
  end if;
  v_dias := (p_fim - p_inicio) + 1;
  v_ant_fim := p_inicio - 1;
  v_ant_ini := p_inicio - v_dias;

  select jsonb_build_object(
    'periodo', jsonb_build_object('inicio', p_inicio, 'fim', p_fim, 'anterior_inicio', v_ant_ini, 'anterior_fim', v_ant_fim),
    'obras_andamento',      (select count(*) from tecnica.obras where status = 'em_andamento'),
    'obras_andamento_ant',  (select count(*) from tecnica.obras where status = 'em_andamento' and created_at::date <= v_ant_fim),
    'obras_orcamento',      (select count(*) from tecnica.obras where status in ('orcamento','planejamento')),
    'obras_atrasadas',      (select count(*) from tecnica.obras
                              where status = 'em_andamento' and previsao_termino < current_date and progresso < 100),
    'recebido',      (select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='receita' and status='pago' and pago_em between p_inicio and p_fim),
    'recebido_ant',  (select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='receita' and status='pago' and pago_em between v_ant_ini and v_ant_fim),
    'gastos',        (select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='despesa' and status='pago' and pago_em between p_inicio and p_fim),
    'gastos_ant',    (select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='despesa' and status='pago' and pago_em between v_ant_ini and v_ant_fim),
    'a_receber',     (select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='receita' and status='pendente'),
    'a_receber_ant', (select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='receita' and status='pendente' and created_at::date <= v_ant_fim),
    'a_pagar',       (select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='despesa' and status='pendente'),
    'receber_vencido',(select coalesce(sum(valor),0) from tecnica.lancamentos where tipo='receita' and status='pendente' and vencimento < current_date),
    'clientes',      (select count(*) from tecnica.clientes where ativo),
    'clientes_ant',  (select count(*) from tecnica.clientes where ativo and created_at::date <= v_ant_fim),
    'tarefas_vencidas',     (select count(*) from tecnica.tarefas where status in ('pendente','em_andamento') and prazo < current_date),
    'orcamentos_pendentes', (select count(*) from tecnica.orcamentos where status = 'enviado'),
    'vistorias_pendentes',  (select count(*) from tecnica.vistorias where status = 'agendada'),
    'laudos_pendentes',     (select count(*) from tecnica.laudos where status in ('em_elaboracao','em_revisao'))
  ) into r;

  return r || jsonb_build_object(
    'saldo', (r->>'recebido')::numeric - (r->>'gastos')::numeric
  );
end $$;

-- ---------------------------------------------------------------------
-- receitas_gastos_mensal(ano) — série para o gráfico de barras
-- ---------------------------------------------------------------------
create or replace function tecnica.receitas_gastos_mensal(p_ano int)
returns table (mes int, recebido numeric, gastos numeric)
language sql stable security invoker set search_path = '' as $$
  select m.mes,
         coalesce(sum(l.valor) filter (where l.tipo = 'receita'), 0) as recebido,
         coalesce(sum(l.valor) filter (where l.tipo = 'despesa'), 0) as gastos
    from generate_series(1, 12) as m(mes)
    left join tecnica.lancamentos l
      on l.status = 'pago'
     and extract(year from l.pago_em) = p_ano
     and extract(month from l.pago_em) = m.mes
   group by m.mes
   order by m.mes
$$;

-- ---------------------------------------------------------------------
-- saldo_acumulado(início, fim) — curva diária do saldo realizado
-- ---------------------------------------------------------------------
create or replace function tecnica.saldo_diario(p_inicio date, p_fim date)
returns table (dia date, saldo numeric)
language sql stable security invoker set search_path = '' as $$
  with dias as (select d::date as dia from generate_series(p_inicio, p_fim, interval '1 day') d),
       mov as (
         select pago_em as dia,
                sum(case when tipo = 'receita' then valor else -valor end) as delta
           from tecnica.lancamentos
          where status = 'pago' and pago_em between p_inicio and p_fim
          group by pago_em)
  select d.dia, sum(coalesce(m.delta, 0)) over (order by d.dia) as saldo
    from dias d left join mov m on m.dia = d.dia
   order by d.dia
$$;

-- ---------------------------------------------------------------------
-- obra_financeiro(obra) — aba Financeiro da obra
-- saldo_previsto = valor contratado − despesas pagas
-- ---------------------------------------------------------------------
create or replace function tecnica.obra_financeiro(p_obra uuid)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'valor_contratado', o.valor_contratado,
    'recebido',  coalesce((select sum(valor) from tecnica.lancamentos where obra_id = o.id and tipo='receita' and status='pago'), 0),
    'a_receber', coalesce((select sum(valor) from tecnica.lancamentos where obra_id = o.id and tipo='receita' and status='pendente'), 0),
    'despesas',  coalesce((select sum(valor) from tecnica.lancamentos where obra_id = o.id and tipo='despesa' and status='pago'), 0),
    'a_pagar',   coalesce((select sum(valor) from tecnica.lancamentos where obra_id = o.id and tipo='despesa' and status='pendente'), 0)
  ) || jsonb_build_object(
    'saldo_previsto', o.valor_contratado - coalesce((select sum(valor) from tecnica.lancamentos where obra_id = o.id and tipo='despesa' and status='pago'), 0),
    'percentual_recebido', case when o.valor_contratado > 0
        then round(100 * coalesce((select sum(valor) from tecnica.lancamentos where obra_id = o.id and tipo='receita' and status='pago'), 0) / o.valor_contratado, 1)
        else 0 end
  )
  from tecnica.obras o where o.id = p_obra
$$;

-- ---------------------------------------------------------------------
-- aprovar_orcamento — atômico: aprova, opcionalmente cria obra + contrato
-- ---------------------------------------------------------------------
create or replace function tecnica.aprovar_orcamento(p_orcamento uuid, p_criar_obra boolean default false)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_orc tecnica.orcamentos%rowtype;
  v_obra uuid;
  v_contrato uuid;
begin
  if not tecnica.is_gestor() then
    raise exception 'Sem permissão para aprovar orçamentos.' using errcode = '42501';
  end if;

  select * into v_orc from tecnica.orcamentos where id = p_orcamento for update;
  if not found then
    raise exception 'Orçamento não encontrado.' using errcode = 'P0002';
  end if;
  if v_orc.status = 'aprovado' then
    return jsonb_build_object('orcamento_id', v_orc.id, 'obra_id', v_orc.obra_id, 'ja_aprovado', true); -- idempotente
  end if;
  if v_orc.status not in ('rascunho','enviado') then
    raise exception 'Orçamento com status % não pode ser aprovado.', v_orc.status using errcode = '22023';
  end if;
  if v_orc.total <= 0 then
    raise exception 'Orçamento sem itens ou com total zerado.' using errcode = '22023';
  end if;

  v_obra := v_orc.obra_id;
  if v_obra is null and p_criar_obra then
    insert into tecnica.obras (nome, cliente_id, status, valor_contratado)
    values (v_orc.titulo, v_orc.cliente_id, 'planejamento', v_orc.total)
    returning id into v_obra;
  elsif v_obra is not null then
    update tecnica.obras set valor_contratado = greatest(valor_contratado, v_orc.total) where id = v_obra;
  end if;

  update tecnica.orcamentos
     set status = 'aprovado', aprovado_em = now(), aprovado_por = tecnica_auth.uid(), obra_id = v_obra
   where id = v_orc.id;

  insert into tecnica.contratos (cliente_id, obra_id, orcamento_id, objeto, valor, status)
  values (v_orc.cliente_id, v_obra, v_orc.id, v_orc.titulo, v_orc.total, 'rascunho')
  returning id into v_contrato;

  return jsonb_build_object('orcamento_id', v_orc.id, 'obra_id', v_obra, 'contrato_id', v_contrato, 'ja_aprovado', false);
end $$;

-- ---------------------------------------------------------------------
-- duplicar_orcamento — cria rascunho a partir de outro
-- ---------------------------------------------------------------------
create or replace function tecnica.duplicar_orcamento(p_orcamento uuid)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_novo uuid;
begin
  if not tecnica.is_gestor() then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  insert into tecnica.orcamentos (cliente_id, obra_id, titulo, validade, desconto, condicoes, observacoes)
  select cliente_id, obra_id, titulo || ' (cópia)', current_date + 15, desconto, condicoes, observacoes
    from tecnica.orcamentos where id = p_orcamento
  returning id into v_novo;
  if v_novo is null then
    raise exception 'Orçamento não encontrado.' using errcode = 'P0002';
  end if;
  insert into tecnica.orcamento_itens (orcamento_id, ordem, descricao, unidade, quantidade, valor_unitario)
  select v_novo, ordem, descricao, unidade, quantidade, valor_unitario
    from tecnica.orcamento_itens where orcamento_id = p_orcamento;
  return v_novo;
end $$;

-- ---------------------------------------------------------------------
-- gerar_parcelas — divide valor em N receitas mensais (contas a receber)
-- ---------------------------------------------------------------------
create or replace function tecnica.gerar_parcelas(
  p_descricao text, p_valor_total numeric, p_parcelas int, p_primeiro_vencimento date,
  p_obra uuid default null, p_cliente uuid default null, p_contrato uuid default null,
  p_categoria text default 'Medição')
returns int
language plpgsql security invoker set search_path = '' as $$
declare
  i int;
  v_base numeric;
  v_resto numeric;
begin
  if not tecnica.is_gestor() then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_parcelas < 1 or p_parcelas > 120 or p_valor_total <= 0 then
    raise exception 'Parâmetros de parcelamento inválidos.' using errcode = '22023';
  end if;
  v_base := trunc(p_valor_total / p_parcelas, 2);
  v_resto := p_valor_total - v_base * p_parcelas;
  for i in 1..p_parcelas loop
    insert into tecnica.lancamentos (tipo, descricao, categoria, valor, vencimento, obra_id, cliente_id, contrato_id, parcela, total_parcelas)
    values ('receita', p_descricao || ' (' || i || '/' || p_parcelas || ')', p_categoria,
            v_base + case when i = p_parcelas then v_resto else 0 end,
            (p_primeiro_vencimento + make_interval(months => i - 1))::date,
            p_obra, p_cliente, p_contrato, i, p_parcelas);
  end loop;
  return p_parcelas;
end $$;

-- ---------------------------------------------------------------------
-- busca_global — barra "Buscar obras, clientes, tarefas, orçamentos…"
-- (respeita RLS: cada papel só encontra o que pode ver)
-- ---------------------------------------------------------------------
create or replace function tecnica.busca_global(p_termo text)
returns table (tipo text, id uuid, titulo text, subtitulo text)
language sql stable security invoker set search_path = '' as $$
  with t as (select '%' || lower(trim(p_termo)) || '%' as q)
  (select 'obra', o.id, o.nome, coalesce(o.endereco, '') from tecnica.obras o, t where lower(o.nome) like t.q or lower(coalesce(o.endereco,'')) like t.q limit 6)
  union all
  (select 'cliente', c.id, c.nome, coalesce(c.email, c.telefone, '') from tecnica.clientes c, t where lower(c.nome) like t.q or coalesce(c.documento,'') like t.q limit 6)
  union all
  (select 'tarefa', ta.id, ta.titulo, coalesce(ta.prazo::text, '') from tecnica.tarefas ta, t where lower(ta.titulo) like t.q limit 6)
  union all
  (select 'orcamento', oc.id, 'Orçamento Nº ' || lpad(oc.numero::text, 5, '0'), oc.titulo from tecnica.orcamentos oc, t where lower(oc.titulo) like t.q or oc.numero::text like t.q limit 6)
$$;

-- Apenas usuários autenticados executam RPCs
do $$
declare f text;
begin
  foreach f in array array[
    'dashboard_resumo(date,date)','receitas_gastos_mensal(integer)','saldo_diario(date,date)',
    'obra_financeiro(uuid)','aprovar_orcamento(uuid,boolean)','duplicar_orcamento(uuid)',
    'gerar_parcelas(text,numeric,integer,date,uuid,uuid,uuid,text)','busca_global(text)']
  loop
    execute format('revoke execute on function tecnica.%s from public, tecnica_anon', f);
    execute format('grant execute on function tecnica.%s to tecnica_autenticado', f);
  end loop;
end $$;

-- >>>>> 20261119000600_storage_auditoria.sql
-- =====================================================================
-- 0006 · Storage (buckets + policies) e trilha de auditoria
-- =====================================================================

-- ---------------------------------------------------------------------
-- BUCKETS
--  obras       (privado) {obra_id}/fotos/*  · {obra_id}/docs/*  · {obra_id}/capa/*
--  documentos  (privado) geral/* · contratos/{id}/* · laudos/{id}/* · financeiro/*
--  avatars     (público) {user_id}/*
--  empresa     (público) logo, assinatura
-- ---------------------------------------------------------------------
insert into tecnica_storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('obras',      'obras',      false, 20971520, array['image/jpeg','image/png','image/webp','image/heic','application/pdf']),
  ('documentos', 'documentos', false, 26214400, array['application/pdf','image/jpeg','image/png','image/webp',
                                                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                                                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                                                    'application/dwg','image/vnd.dwg']),
  ('avatars',    'avatars',    true,  2097152,  array['image/jpeg','image/png','image/webp']),
  ('empresa',    'empresa',    true,  2097152,  array['image/jpeg','image/png','image/webp','image/svg+xml'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- OBRAS ---------------------------------------------------------------
create policy "obras: leitura por quem acessa a obra" on tecnica_storage.objects for select to tecnica_autenticado
  using (bucket_id = 'obras' and tecnica.can_access_obra(tecnica.try_uuid((tecnica_storage.foldername(name))[1]))
         and (tecnica.is_staff()
              or exists (select 1 from tecnica.obra_fotos f where f.storage_path = name)      -- RLS de obra_fotos filtra visivel_cliente
              or exists (select 1 from tecnica.documentos d where d.storage_path = name)
              or (tecnica_storage.foldername(name))[2] = 'capa'));
create policy "obras: upload por quem edita a obra" on tecnica_storage.objects for insert to tecnica_autenticado
  with check (bucket_id = 'obras' and tecnica.can_edit_obra(tecnica.try_uuid((tecnica_storage.foldername(name))[1])));
create policy "obras: exclusão gestor ou autor" on tecnica_storage.objects for delete to tecnica_autenticado
  using (bucket_id = 'obras' and (tecnica.is_gestor()
         or (owner_id = tecnica_auth.uid()::text and tecnica.can_edit_obra(tecnica.try_uuid((tecnica_storage.foldername(name))[1])))));

-- DOCUMENTOS ----------------------------------------------------------
create policy "documentos: leitura" on tecnica_storage.objects for select to tecnica_autenticado
  using (bucket_id = 'documentos' and (
           tecnica.is_gestor()
        or (tecnica.is_staff() and (tecnica_storage.foldername(name))[1] = 'geral')
        or exists (select 1 from tecnica.contratos c where c.storage_path = name)   -- RLS de contratos aplica
        or exists (select 1 from tecnica.laudos l where l.storage_path = name)));     -- RLS de laudos aplica
create policy "documentos: escrita gestor" on tecnica_storage.objects for insert to tecnica_autenticado
  with check (bucket_id = 'documentos' and tecnica.is_gestor());
create policy "documentos: atualização gestor" on tecnica_storage.objects for update to tecnica_autenticado
  using (bucket_id = 'documentos' and tecnica.is_gestor()) with check (bucket_id = 'documentos' and tecnica.is_gestor());
create policy "documentos: exclusão gestor" on tecnica_storage.objects for delete to tecnica_autenticado
  using (bucket_id = 'documentos' and tecnica.is_gestor());

-- AVATARS -------------------------------------------------------------
create policy "avatars: leitura" on tecnica_storage.objects for select to tecnica_autenticado
  using (bucket_id = 'avatars');
create policy "avatars: próprio usuário" on tecnica_storage.objects for insert to tecnica_autenticado
  with check (bucket_id = 'avatars' and (tecnica_storage.foldername(name))[1] = tecnica_auth.uid()::text and tecnica.current_app_role() is not null);
create policy "avatars: atualizar próprio" on tecnica_storage.objects for update to tecnica_autenticado
  using (bucket_id = 'avatars' and (tecnica_storage.foldername(name))[1] = tecnica_auth.uid()::text)
  with check (bucket_id = 'avatars' and (tecnica_storage.foldername(name))[1] = tecnica_auth.uid()::text);
create policy "avatars: excluir próprio" on tecnica_storage.objects for delete to tecnica_autenticado
  using (bucket_id = 'avatars' and (tecnica_storage.foldername(name))[1] = tecnica_auth.uid()::text);

-- EMPRESA -------------------------------------------------------------
create policy "empresa: leitura" on tecnica_storage.objects for select to tecnica_autenticado using (bucket_id = 'empresa');
create policy "empresa: escrita gestor" on tecnica_storage.objects for insert to tecnica_autenticado
  with check (bucket_id = 'empresa' and tecnica.is_gestor());
create policy "empresa: atualização gestor" on tecnica_storage.objects for update to tecnica_autenticado
  using (bucket_id = 'empresa' and tecnica.is_gestor()) with check (bucket_id = 'empresa' and tecnica.is_gestor());
create policy "empresa: exclusão gestor" on tecnica_storage.objects for delete to tecnica_autenticado
  using (bucket_id = 'empresa' and tecnica.is_gestor());

-- ---------------------------------------------------------------------
-- AUDITORIA
-- ---------------------------------------------------------------------
create table if not exists tecnica.audit_log (
  id          bigint generated always as identity primary key,
  tabela      text not null,
  registro_id text,
  acao        text not null check (acao in ('INSERT','UPDATE','DELETE')),
  user_id     uuid default tecnica_auth.uid(),
  antes       jsonb,
  depois      jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists audit_log_tabela_idx on tecnica.audit_log (tabela, created_at desc);
alter table tecnica.audit_log enable row level security;
create policy audit_select on tecnica.audit_log for select to tecnica_autenticado using (tecnica.is_gestor());
-- sem insert/update/delete pelo cliente: só o trigger grava
revoke all on tecnica.audit_log from tecnica_anon;

create or replace function tecnica.tg_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_antes jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_depois jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and v_antes - 'updated_at' = v_depois - 'updated_at' then
    return new; -- nada mudou de fato
  end if;
  insert into tecnica.audit_log (tabela, registro_id, acao, user_id, antes, depois)
  values (tg_table_name,
          coalesce(v_depois ->> 'id', v_antes ->> 'id', v_depois ->> 'user_id', v_antes ->> 'user_id'),
          tg_op, tecnica_auth.uid(), v_antes, v_depois);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','user_roles','empresa_config','obras','orcamentos','contratos','lancamentos','laudos','clientes']
  loop
    execute format('drop trigger if exists %I on tecnica.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on tecnica.%I for each row execute function tecnica.tg_audit()', t || '_audit', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- REALTIME — somente onde há ganho real:
--   profiles (bloquear quem é desativado enquanto está logado)
--   user_roles (papel alterado reflete na hora)
-- ---------------------------------------------------------------------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin execute 'alter publication supabase_realtime add table tecnica.profiles'; exception when duplicate_object then null; end;
    begin execute 'alter publication supabase_realtime add table tecnica.user_roles'; exception when duplicate_object then null; end;
  end if;
end $$;

-- >>>>> 20261124000700_login_usuario.sql
-- =====================================================================
-- 0007 · Login por NOME DE USUÁRIO ou E-MAIL (e-mail opcional)
-- * profiles.username único (minúsculo: letras, números, ponto, _ e -)
-- * Usuário sem e-mail recebe no Auth um e-mail técnico
--   <username>@usuarios.tecnica.local (não recebe mensagens; perfil fica sem e-mail)
-- * login_email(login) resolve usuário → e-mail de acesso (usado antes do login)
-- =====================================================================

alter table tecnica.profiles add column if not exists username text;
alter table tecnica.profiles alter column email drop not null;

-- preenche usernames de quem já existe
update tecnica.profiles p
   set username = sub.u
  from (select id, regexp_replace(lower(split_part(coalesce(email, id::text), '@', 1)), '[^a-z0-9._-]', '', 'g')
               || case when row_number() over (partition by regexp_replace(lower(split_part(coalesce(email, id::text), '@', 1)), '[^a-z0-9._-]', '', 'g') order by created_at) > 1
                       then row_number() over (partition by regexp_replace(lower(split_part(coalesce(email, id::text), '@', 1)), '[^a-z0-9._-]', '', 'g') order by created_at)::text else '' end as u
          from tecnica.profiles) sub
 where sub.id = p.id and p.username is null;

alter table tecnica.profiles alter column username set not null;
alter table tecnica.profiles drop constraint if exists profiles_username_ck;
alter table tecnica.profiles add constraint profiles_username_ck check (username ~ '^[a-z0-9._-]{3,30}$');
create unique index if not exists profiles_username_uk on tecnica.profiles (username);

-- e-mail técnico nunca aparece como e-mail do perfil
create or replace function tecnica.is_tech_email(e text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(lower(e) like '%@usuarios.tecnica.local', false)
$$;
update tecnica.profiles set email = null where tecnica.is_tech_email(email);

-- gera username livre a partir de uma base
create or replace function tecnica.username_livre(p_base text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  b text := left(regexp_replace(lower(coalesce(p_base, '')), '[^a-z0-9._-]', '', 'g'), 26);
  u text;
  n int := 1;
begin
  if length(b) < 3 then b := 'usuario'; end if;
  u := b;
  while exists (select 1 from tecnica.profiles where username = u) loop
    n := n + 1; u := b || n;
  end loop;
  return u;
end $$;
revoke execute on function tecnica.username_livre(text) from public, tecnica_anon, tecnica_autenticado;

-- novo usuário: agora grava username e trata e-mail técnico
create or replace function tecnica.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role tecnica.app_role;
  v_meta_role text := new.raw_app_meta_data ->> 'role';
  v_cliente uuid := tecnica.try_uuid(new.raw_app_meta_data ->> 'cliente_id');
  v_user text := lower(nullif(trim(coalesce(new.raw_user_meta_data ->> 'username', new.raw_app_meta_data ->> 'username')), ''));
begin
  if not exists (select 1 from tecnica.user_roles where role = 'admin_master') then
    v_role := 'admin_master';
  elsif v_meta_role in ('administrador','colaborador','cliente') then
    v_role := v_meta_role::tecnica.app_role;
  else
    v_role := 'colaborador';
  end if;

  if v_user is null or v_user !~ '^[a-z0-9._-]{3,30}$' or exists (select 1 from tecnica.profiles where username = v_user) then
    v_user := tecnica.username_livre(coalesce(v_user, split_part(new.email, '@', 1)));
  end if;

  insert into tecnica.profiles (id, nome, email, username, telefone, cargo, cliente_id)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'nome'), ''), split_part(new.email, '@', 1)),
    case when tecnica.is_tech_email(new.email) then null else lower(new.email) end,
    v_user,
    nullif(regexp_replace(coalesce(new.raw_user_meta_data ->> 'telefone',''), '\D', '', 'g'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'cargo'), ''),
    case when v_role = 'cliente' then v_cliente end
  )
  on conflict (id) do nothing;

  insert into tecnica.user_roles (user_id, role) values (new.id, v_role)
  on conflict (user_id) do nothing;
  return new;
end $$;

create or replace function tecnica.handle_user_email_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email then
    update tecnica.profiles
       set email = case when tecnica.is_tech_email(new.email) then null else lower(new.email) end
     where id = new.id;
  end if;
  return new;
end $$;

-- usuário comum não troca o próprio username (só gestor, via edge function/service role)
create or replace function tecnica.tg_protect_username()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.username is distinct from old.username and tecnica_auth.uid() is not null and not tecnica.is_gestor() then
    raise exception 'Somente o administrador altera o nome de usuário.' using errcode = '42501';
  end if;
  new.username := lower(new.username);
  return new;
end $$;
drop trigger if exists profiles_username_protect on tecnica.profiles;
create trigger profiles_username_protect before update of username on tecnica.profiles
  for each row execute function tecnica.tg_protect_username();

-- Resolve "usuário ou e-mail" → e-mail de acesso (chamado ANTES do login).
-- Retorna nulo se não existir; a tela mostra sempre a mesma mensagem genérica.
create or replace function tecnica.login_email(p_login text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  l text := lower(trim(coalesce(p_login, '')));
  r text;
begin
  if l = '' or length(l) > 254 then return null; end if;
  if position('@' in l) > 0 then return l; end if;
  select u.email into r
    from tecnica.profiles p join tecnica_auth.users u on u.id = p.id
   where p.username = l and p.ativo;
  return r;
end $$;
revoke execute on function tecnica.login_email(text) from public;
grant execute on function tecnica.login_email(text) to tecnica_anon, tecnica_autenticado;

-- busca global também por username
comment on column tecnica.profiles.username is 'Login alternativo ao e-mail (minúsculo, único).';

-- >>>>> 20261202000100_assinatura_link_www.sql
-- Assinatura "by: efcsys" passa a apontar para https://www.efcsys.com
alter table tecnica.empresa_config alter column assinatura_link set default 'https://www.efcsys.com';
update tecnica.empresa_config
   set assinatura_link = 'https://www.efcsys.com'
 where assinatura_link in ('https://efcsys.com', 'http://efcsys.com', 'https://efcsys.com/', 'efcsys.com');

-- >>>>> 20261211000100_ordens_compra.sql
-- =====================================================================
-- Ordens de Compra (OC) por obra + itens + pagamentos
-- Modelo do "Relatório de Custos" da Técnica Engenharia:
--   total das OCs · pagamentos comprovados · pagamento informado sem comprovante
--   · saldo sem pagamento confirmado · compras a regularizar (sem valor)
-- =====================================================================

do $$ begin
  create type tecnica.oc_situacao as enum ('a_regularizar','rascunho','emitida','cancelada');
exception when duplicate_object then null; end $$;
do $$ begin
  -- situação manual enquanto não há pagamento lançado
  create type tecnica.oc_status_pagamento as enum ('pendente','a_confirmar','faturado');
exception when duplicate_object then null; end $$;

create table if not exists tecnica.ordens_compra (
  id                uuid primary key default gen_random_uuid(),
  obra_id           uuid not null references tecnica.obras(id) on delete cascade,
  ano               int not null default extract(year from current_date)::int,
  numero            int,                                   -- sequência por obra/ano (OC 010/2026)
  situacao          tecnica.oc_situacao not null default 'rascunho',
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
  status_pagamento  tecnica.oc_status_pagamento not null default 'pendente',
  nf_numero         text,
  condicoes         text,                                  -- uma condição por linha (vira lista no PDF)
  observacoes       text,                                  -- pendências / informações
  total             numeric(14,2) not null default 0,      -- soma dos itens (trigger)
  created_by        uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (obra_id, ano, numero)
);
create index if not exists ordens_compra_obra_idx on tecnica.ordens_compra (obra_id, ano, numero);
create trigger ordens_compra_updated_at before update on tecnica.ordens_compra
  for each row execute function tecnica.tg_set_updated_at();

-- numeração automática: próxima OC da obra no ano (compras "a regularizar" ficam sem número)
create or replace function tecnica.tg_oc_numero()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.situacao <> 'a_regularizar' and new.numero is null then
    perform pg_advisory_xact_lock(hashtext(new.obra_id::text || new.ano::text));
    select coalesce(max(numero), 0) + 1 into new.numero
      from tecnica.ordens_compra where obra_id = new.obra_id and ano = new.ano;
  end if;
  return new;
end $$;
create trigger ordens_compra_numero before insert or update of situacao on tecnica.ordens_compra
  for each row execute function tecnica.tg_oc_numero();

create table if not exists tecnica.oc_itens (
  id              uuid primary key default gen_random_uuid(),
  oc_id           uuid not null references tecnica.ordens_compra(id) on delete cascade,
  ordem           int not null default 0,
  descricao       text not null,
  unidade         text not null default 'un.',
  quantidade      numeric(14,3) not null default 1 check (quantidade > 0),
  valor_unitario  numeric(14,2) not null default 0 check (valor_unitario >= 0),
  subtotal        numeric(14,2) generated always as (round(quantidade * valor_unitario, 2)) stored,
  created_at      timestamptz not null default now()
);
create index if not exists oc_itens_oc_idx on tecnica.oc_itens (oc_id, ordem);

create or replace function tecnica.tg_oc_total()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid := coalesce(new.oc_id, old.oc_id);
begin
  update tecnica.ordens_compra
     set total = coalesce((select sum(subtotal) from tecnica.oc_itens where oc_id = v), 0)
   where id = v;
  return null;
end $$;
create trigger oc_itens_total after insert or update or delete on tecnica.oc_itens
  for each row execute function tecnica.tg_oc_total();

create table if not exists tecnica.oc_pagamentos (
  id                uuid primary key default gen_random_uuid(),
  oc_id             uuid not null references tecnica.ordens_compra(id) on delete cascade,
  data              date not null default current_date,
  valor             numeric(14,2) not null check (valor > 0),
  comprovado        boolean not null default false,       -- false = "pago informado, sem comprovante"
  recebedor         text,
  comprovante_path  text,                                  -- bucket "obras": {obra_id}/oc/...
  observacao        text,
  created_by        uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at        timestamptz not null default now()
);
create index if not exists oc_pagamentos_oc_idx on tecnica.oc_pagamentos (oc_id, data);

-- ---------------------------------------------------------------- Assinatura eletrônica
-- Cada OC é assinada por duas partes: Técnica (admin) e cliente da obra.
-- A assinatura guarda quem assinou, quando e o hash SHA-256 do conteúdo da OC naquele momento.
create table if not exists tecnica.oc_assinaturas (
  id              uuid primary key default gen_random_uuid(),
  oc_id           uuid not null references tecnica.ordens_compra(id) on delete cascade,
  parte           text not null check (parte in ('tecnica','cliente')),
  user_id         uuid not null references tecnica_auth.users(id) on delete restrict,
  nome            text not null,
  documento_hash  text not null,
  assinatura_img  text check (assinatura_img is null or (assinatura_img like 'data:image/png;base64,%' and length(assinatura_img) < 300000)),
  user_agent      text,
  assinado_em     timestamptz not null default now(),
  unique (oc_id, parte)
);

-- hash do que foi assinado: cabeçalho comercial + itens (pagamentos e status ficam fora, mudam depois)
create or replace function tecnica.oc_conteudo_hash(p_oc uuid)
returns text language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'oc', jsonb_build_object('obra', o.obra_id, 'numero', o.numero, 'ano', o.ano, 'fornecedor', o.fornecedor_nome,
          'cnpj', o.fornecedor_cnpj, 'objeto', o.objeto, 'emissao', o.data_emissao, 'forma', o.forma_pagamento,
          'dados', o.dados_pagamento, 'local', o.local_utilizacao, 'condicoes', o.condicoes, 'total', o.total),
    'itens', coalesce((select jsonb_agg(jsonb_build_array(i.descricao, i.unidade, i.quantidade, i.valor_unitario) order by i.ordem, i.created_at)
                         from tecnica.oc_itens i where i.oc_id = o.id), '[]'::jsonb))::text, 'UTF8')), 'hex')
    from tecnica.ordens_compra o where o.id = p_oc
$$;

create or replace function tecnica.assinar_oc(p_oc uuid, p_nome text, p_img text default null, p_user_agent text default null)
returns tecnica.oc_assinaturas language plpgsql security definer set search_path = '' as $$
declare v_oc tecnica.ordens_compra; v_parte text; r tecnica.oc_assinaturas;
begin
  v_parte := case when tecnica.is_gestor() then 'tecnica' when tecnica.current_app_role() = 'cliente' then 'cliente' end;
  if v_parte is null then raise exception 'Sem permissão para assinar' using errcode = '42501'; end if;
  select * into v_oc from tecnica.ordens_compra where id = p_oc for update;
  if not found or not tecnica.can_access_obra(v_oc.obra_id) then raise exception 'OC não encontrada' using errcode = 'P0002'; end if;
  if v_oc.situacao <> 'emitida' then raise exception 'Só OCs emitidas podem ser assinadas' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_nome, ''))) < 3 then raise exception 'Informe o nome completo de quem assina' using errcode = 'P0001'; end if;
  insert into tecnica.oc_assinaturas (oc_id, parte, user_id, nome, documento_hash, assinatura_img, user_agent)
  values (p_oc, v_parte, tecnica_auth.uid(), trim(p_nome), tecnica.oc_conteudo_hash(p_oc), p_img, left(p_user_agent, 300))
  returning * into r;
  return r;
exception when unique_violation then
  raise exception 'Esta OC já foi assinada por esta parte' using errcode = 'P0001';
end $$;

-- gestor desfaz as assinaturas para corrigir a OC (fica no audit_log)
create or replace function tecnica.revogar_assinaturas_oc(p_oc uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not tecnica.is_gestor() then raise exception 'Sem permissão' using errcode = '42501'; end if;
  delete from tecnica.oc_assinaturas where oc_id = p_oc;
end $$;

-- OC assinada não muda de conteúdo (status, NF, recebimento e observações continuam livres)
create or replace function tecnica.tg_oc_travada()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from tecnica.oc_assinaturas a where a.oc_id = old.id) and
     (new.fornecedor_nome, new.fornecedor_cnpj, new.objeto, new.data_emissao, new.forma_pagamento, new.dados_pagamento,
      new.local_utilizacao, new.condicoes, new.situacao, new.numero, new.obra_id)
     is distinct from
     (old.fornecedor_nome, old.fornecedor_cnpj, old.objeto, old.data_emissao, old.forma_pagamento, old.dados_pagamento,
      old.local_utilizacao, old.condicoes, old.situacao, old.numero, old.obra_id) then
    raise exception 'OC assinada: revogue as assinaturas para alterar o conteúdo' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger ordens_compra_travada before update on tecnica.ordens_compra for each row execute function tecnica.tg_oc_travada();

create or replace function tecnica.tg_oc_itens_travada()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v uuid := case when tg_op = 'DELETE' then old.oc_id else new.oc_id end;
begin
  -- exclusão em cascata da OC inteira é permitida
  if exists (select 1 from tecnica.oc_assinaturas a where a.oc_id = v)
     and (tg_op <> 'DELETE' or exists (select 1 from tecnica.ordens_compra where id = v)) then
    raise exception 'OC assinada: revogue as assinaturas para alterar os itens' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger oc_itens_travada before insert or update or delete on tecnica.oc_itens for each row execute function tecnica.tg_oc_itens_travada();

-- ---------------------------------------------------------------- RLS
-- Ambiente restrito: só administradores e o cliente da obra. Colaborador não acessa OCs.
alter table tecnica.ordens_compra enable row level security;
alter table tecnica.oc_itens enable row level security;
alter table tecnica.oc_pagamentos enable row level security;
alter table tecnica.oc_assinaturas enable row level security;

create policy oc_select on tecnica.ordens_compra for select to tecnica_autenticado
  using (tecnica.is_gestor() or (tecnica.current_app_role() = 'cliente' and situacao = 'emitida' and tecnica.can_access_obra(obra_id)));
create policy oc_write on tecnica.ordens_compra for all to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());

create policy oc_itens_select on tecnica.oc_itens for select to tecnica_autenticado
  using (exists (select 1 from tecnica.ordens_compra o where o.id = oc_id));      -- herda a RLS da OC
create policy oc_itens_write on tecnica.oc_itens for all to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());

create policy oc_pag_select on tecnica.oc_pagamentos for select to tecnica_autenticado
  using (exists (select 1 from tecnica.ordens_compra o where o.id = oc_id));
create policy oc_pag_write on tecnica.oc_pagamentos for all to tecnica_autenticado
  using (tecnica.is_gestor()) with check (tecnica.is_gestor());

-- assinaturas: leitura junto com a OC; gravação só pela função assinar_oc
create policy oc_ass_select on tecnica.oc_assinaturas for select to tecnica_autenticado
  using (exists (select 1 from tecnica.ordens_compra o where o.id = oc_id));

revoke all on tecnica.ordens_compra, tecnica.oc_itens, tecnica.oc_pagamentos, tecnica.oc_assinaturas from tecnica_anon;
revoke insert, update, delete on tecnica.oc_assinaturas from tecnica_autenticado;
revoke execute on function tecnica.assinar_oc(uuid, text, text, text), tecnica.revogar_assinaturas_oc(uuid), tecnica.oc_conteudo_hash(uuid) from public, tecnica_anon;
grant execute on function tecnica.assinar_oc(uuid, text, text, text), tecnica.revogar_assinaturas_oc(uuid), tecnica.oc_conteudo_hash(uuid) to tecnica_autenticado;


-- ---------------------------------------------------------------- Storage: comprovantes em obras/{obra}/oc/...
-- Pasta "oc" fica fora do alcance do colaborador: só gestor envia; leitura por quem vê o pagamento (gestor / cliente).
drop policy if exists "obras: leitura por quem acessa a obra" on tecnica_storage.objects;
create policy "obras: leitura por quem acessa a obra" on tecnica_storage.objects for select to tecnica_autenticado
  using (bucket_id = 'obras' and tecnica.can_access_obra(tecnica.try_uuid((tecnica_storage.foldername(name))[1]))
         and case when (tecnica_storage.foldername(name))[2] = 'oc'
                  then exists (select 1 from tecnica.oc_pagamentos p where p.comprovante_path = name)   -- RLS de oc_pagamentos filtra
                  else (tecnica.is_staff()
                        or exists (select 1 from tecnica.obra_fotos f where f.storage_path = name)
                        or exists (select 1 from tecnica.documentos d where d.storage_path = name)
                        or (tecnica_storage.foldername(name))[2] = 'capa') end);
drop policy if exists "obras: upload por quem edita a obra" on tecnica_storage.objects;
create policy "obras: upload por quem edita a obra" on tecnica_storage.objects for insert to tecnica_autenticado
  with check (bucket_id = 'obras' and tecnica.can_edit_obra(tecnica.try_uuid((tecnica_storage.foldername(name))[1]))
              and ((tecnica_storage.foldername(name))[2] is distinct from 'oc' or tecnica.is_gestor()));

-- auditoria
drop trigger if exists ordens_compra_audit on tecnica.ordens_compra;
create trigger ordens_compra_audit after insert or update or delete on tecnica.ordens_compra
  for each row execute function tecnica.tg_audit();
drop trigger if exists oc_pagamentos_audit on tecnica.oc_pagamentos;
create trigger oc_pagamentos_audit after insert or update or delete on tecnica.oc_pagamentos
  for each row execute function tecnica.tg_audit();
drop trigger if exists oc_assinaturas_audit on tecnica.oc_assinaturas;
create trigger oc_assinaturas_audit after insert or update or delete on tecnica.oc_assinaturas
  for each row execute function tecnica.tg_audit();

-- >>>>> 20261211000200_login_seguro.sql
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

create table if not exists tecnica.login_tentativas (
  id        bigint generated always as identity primary key,
  login     text not null,
  criado_em timestamptz not null default now()
);
create index if not exists login_tentativas_login_idx on tecnica.login_tentativas (login, criado_em desc);
alter table tecnica.login_tentativas enable row level security;
revoke all on tecnica.login_tentativas from public, tecnica_anon, tecnica_autenticado;

create or replace function tecnica.login_email(p_login text, p_senha text)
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

  delete from tecnica.login_tentativas where criado_em < now() - interval '1 day';
  if (select count(*) from tecnica.login_tentativas
       where login = l and criado_em > now() - interval '15 minutes') >= 10 then
    raise exception 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' using errcode = 'P0001';
  end if;

  select u.email, u.encrypted_password, p.ativo
    into v_email, v_hash, v_ativo
    from tecnica.profiles p join tecnica_auth.users u on u.id = p.id
   where p.username = l;

  if v_hash is null or v_hash = '' then
    perform tecnica_ext.crypt(p_senha, tecnica_ext.gen_salt('bf'));  -- mesmo tempo de resposta
    insert into tecnica.login_tentativas (login) values (l);
    return null;
  end if;
  if tecnica_ext.crypt(p_senha, v_hash) <> v_hash then
    insert into tecnica.login_tentativas (login) values (l);
    return null;
  end if;

  -- senha certa: só agora pode dizer que o acesso está desativado
  if not coalesce(v_ativo, false) then
    raise exception 'Seu acesso está desativado. Procure o administrador.' using errcode = 'P0001';
  end if;
  delete from tecnica.login_tentativas where login = l;
  return v_email;
end $$;
revoke execute on function tecnica.login_email(text, text) from public;
grant execute on function tecnica.login_email(text, text) to tecnica_anon, tecnica_autenticado;

-- a versão antiga, que devolvia o e-mail sem senha, sai do ar
drop function if exists tecnica.login_email(text);

notify pgrst, 'reload schema';

-- >>>>> 20261213000100_oc_pagamento_cliente.sql
-- =====================================================================
-- Cliente anexa o comprovante depois de pagar a OC (v2.4.0)
-- - cliente da obra lança o pagamento de uma OC emitida, sempre com comprovante
-- - o pagamento fica marcado como "enviado pelo cliente"; só o gestor edita/exclui
-- =====================================================================

alter table tecnica.oc_pagamentos add column if not exists enviado_por_cliente boolean not null default false;

create or replace function tecnica.tg_oc_pag_origem()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.enviado_por_cliente := coalesce(tecnica.current_app_role() = 'cliente', false);
  if new.enviado_por_cliente then
    new.comprovado := true;            -- comprovante anexado = pagamento comprovado
    new.created_by := tecnica_auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists oc_pagamentos_origem on tecnica.oc_pagamentos;
create trigger oc_pagamentos_origem before insert on tecnica.oc_pagamentos
  for each row execute function tecnica.tg_oc_pag_origem();

-- cliente só insere: OC emitida que ele enxerga, comprovante na pasta daquela OC
drop policy if exists oc_pag_insert_cliente on tecnica.oc_pagamentos;
create policy oc_pag_insert_cliente on tecnica.oc_pagamentos for insert to tecnica_autenticado
  with check (
    tecnica.current_app_role() = 'cliente'
    and comprovante_path is not null
    and exists (select 1 from tecnica.ordens_compra o
                 where o.id = oc_id and o.situacao = 'emitida'
                   and comprovante_path like o.obra_id::text || '/oc/' || o.id::text || '/%')
  );

-- Storage: cliente envia comprovante só para obras/{obra}/oc/{oc}/ de uma OC que ele vê
drop policy if exists "obras: upload por quem edita a obra" on tecnica_storage.objects;
create policy "obras: upload por quem edita a obra" on tecnica_storage.objects for insert to tecnica_autenticado
  with check (bucket_id = 'obras' and (
    (tecnica.can_edit_obra(tecnica.try_uuid((tecnica_storage.foldername(name))[1]))
       and ((tecnica_storage.foldername(name))[2] is distinct from 'oc' or tecnica.is_gestor()))
    or ((tecnica_storage.foldername(name))[2] = 'oc' and tecnica.current_app_role() = 'cliente'
       and exists (select 1 from tecnica.ordens_compra o              -- RLS: só OC emitida da obra dele
                    where o.id = tecnica.try_uuid((tecnica_storage.foldername(name))[3])
                      and o.obra_id = tecnica.try_uuid((tecnica_storage.foldername(name))[1])))
  ));
