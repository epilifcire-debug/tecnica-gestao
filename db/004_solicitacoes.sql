-- Solicitação de material: 1ª etapa das compras (solicitação → comparativo de cotações → ordem de compra).
-- Nasce pelo bot do WhatsApp (origem 'whatsapp') ou no app. O bot só insere; quem muda o status é gestor.
do $$ begin
  create type tecnica.solicitacao_status as enum ('aberta','em_cotacao','atendida','cancelada');
exception when duplicate_object then null; end $$;

create table if not exists tecnica.solicitacoes_material (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references tecnica.obras(id) on delete cascade,
  status       tecnica.solicitacao_status not null default 'aberta',
  solicitante  text not null check (length(trim(solicitante)) >= 1),
  origem       text not null default 'app' check (origem in ('app','whatsapp')),
  observacoes  text,
  created_by   uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists solicitacoes_material_obra_idx on tecnica.solicitacoes_material (obra_id, created_at desc);
create trigger solicitacoes_material_updated_at before update on tecnica.solicitacoes_material
  for each row execute function tecnica.tg_set_updated_at();
create trigger solicitacoes_material_audit after insert or update or delete on tecnica.solicitacoes_material
  for each row execute function tecnica.tg_audit();

create table if not exists tecnica.solicitacao_itens (
  id              uuid primary key default gen_random_uuid(),
  solicitacao_id  uuid not null references tecnica.solicitacoes_material(id) on delete cascade,
  ordem           int not null default 0,
  descricao       text not null check (length(trim(descricao)) >= 2),
  unidade         text not null default 'un',
  quantidade      numeric(14,3) not null check (quantidade > 0),
  material_id     uuid references tecnica.materiais(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists solicitacao_itens_idx on tecnica.solicitacao_itens (solicitacao_id, ordem);

alter table tecnica.solicitacoes_material enable row level security;
alter table tecnica.solicitacao_itens enable row level security;
create policy sol_select on tecnica.solicitacoes_material for select to tecnica_autenticado using (tecnica.is_staff());
create policy sol_write on tecnica.solicitacoes_material for all to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy sol_itens_select on tecnica.solicitacao_itens for select to tecnica_autenticado
  using (exists (select 1 from tecnica.solicitacoes_material s where s.id = solicitacao_itens.solicitacao_id));
create policy sol_itens_write on tecnica.solicitacao_itens for all to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
