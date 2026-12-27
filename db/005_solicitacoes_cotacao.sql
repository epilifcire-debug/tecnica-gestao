-- Solicitação de material vira "Solicitação de cotação" (modelo S.C 001 - OBRA ...): número por obra e dados para o fornecedor.
alter table tecnica.solicitacoes_material
  add column if not exists numero int,
  add column if not exists prazo_retorno date,
  add column if not exists local_entrega text,
  add column if not exists data_necessaria date;
create unique index if not exists solicitacoes_material_numero_uq on tecnica.solicitacoes_material (obra_id, numero);

create or replace function tecnica.tg_solicitacao_numero()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.numero is null then
    perform pg_advisory_xact_lock(hashtext('sc' || new.obra_id::text));
    select coalesce(max(numero), 0) + 1 into new.numero from tecnica.solicitacoes_material where obra_id = new.obra_id;
  end if;
  return new;
end $$;
drop trigger if exists solicitacoes_material_numero on tecnica.solicitacoes_material;
create trigger solicitacoes_material_numero before insert on tecnica.solicitacoes_material
  for each row execute function tecnica.tg_solicitacao_numero();
