-- OC no modelo "OC 001/2026 - OBRA" da Técnica: referência do orçamento, contato do fornecedor,
-- prazo de entrega em texto, código do item e item "A COTAR" (sem preço, fica fora do total).
alter table tecnica.ordens_compra
  add column if not exists referencia text,
  add column if not exists fornecedor_contato text,
  add column if not exists prazo_entrega_obs text;
alter table tecnica.oc_itens
  add column if not exists codigo text,
  add column if not exists a_cotar boolean not null default false;

-- OC assinada também trava os campos novos do cabeçalho
create or replace function tecnica.tg_oc_travada()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from tecnica.oc_assinaturas a where a.oc_id = old.id) and
     (new.fornecedor_nome, new.fornecedor_cnpj, new.objeto, new.data_emissao, new.forma_pagamento, new.dados_pagamento,
      new.local_utilizacao, new.condicoes, new.situacao, new.numero, new.obra_id, new.referencia, new.fornecedor_contato, new.prazo_entrega_obs)
     is distinct from
     (old.fornecedor_nome, old.fornecedor_cnpj, old.objeto, old.data_emissao, old.forma_pagamento, old.dados_pagamento,
      old.local_utilizacao, old.condicoes, old.situacao, old.numero, old.obra_id, old.referencia, old.fornecedor_contato, old.prazo_entrega_obs) then
    raise exception 'OC assinada: revogue as assinaturas para alterar o conteúdo' using errcode = 'P0001';
  end if;
  return new;
end $$;
