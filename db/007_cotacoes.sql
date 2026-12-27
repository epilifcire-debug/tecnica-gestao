-- Cotação (2ª etapa das compras): preços de cada fornecedor para os itens de uma solicitação (S.C).
-- Vem do bot do WhatsApp ("bot, cotação: ...") ou do app. Mandar de novo o mesmo fornecedor vale a última cotação dele.
create table if not exists tecnica.cotacoes (
  id                  uuid primary key default gen_random_uuid(),
  solicitacao_id      uuid not null references tecnica.solicitacoes_material(id) on delete cascade,
  fornecedor          text not null check (length(trim(fornecedor)) >= 2),
  contato             text,
  frete               numeric(14,2) check (frete is null or frete >= 0),
  prazo_entrega       text,
  condicao_pagamento  text,
  observacoes         text,
  origem              text not null default 'app' check (origem in ('app','whatsapp')),
  created_by          uuid references tecnica_auth.users(id) on delete set null default tecnica_auth.uid(),
  created_at          timestamptz not null default now()
);
create index if not exists cotacoes_solicitacao_idx on tecnica.cotacoes (solicitacao_id, created_at);
create trigger cotacoes_audit after insert or update or delete on tecnica.cotacoes
  for each row execute function tecnica.tg_audit();

create table if not exists tecnica.cotacao_precos (
  id                   uuid primary key default gen_random_uuid(),
  cotacao_id           uuid not null references tecnica.cotacoes(id) on delete cascade,
  solicitacao_item_id  uuid not null references tecnica.solicitacao_itens(id) on delete cascade,
  valor_unitario       numeric(14,2) not null check (valor_unitario >= 0),
  unique (cotacao_id, solicitacao_item_id)
);

-- OC nascida de uma solicitação/cotação (3ª etapa): o bot cria só em preparação (minuta); admin emite no app.
alter table tecnica.ordens_compra add column if not exists solicitacao_id uuid references tecnica.solicitacoes_material(id) on delete set null;

alter table tecnica.cotacoes enable row level security;
alter table tecnica.cotacao_precos enable row level security;
create policy cot_select on tecnica.cotacoes for select to tecnica_autenticado using (tecnica.is_staff());
create policy cot_write on tecnica.cotacoes for all to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
create policy cot_precos_select on tecnica.cotacao_precos for select to tecnica_autenticado
  using (exists (select 1 from tecnica.cotacoes c where c.id = cotacao_precos.cotacao_id));
create policy cot_precos_write on tecnica.cotacao_precos for all to tecnica_autenticado using (tecnica.is_gestor()) with check (tecnica.is_gestor());
