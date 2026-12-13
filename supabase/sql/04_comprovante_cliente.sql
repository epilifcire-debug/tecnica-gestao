-- Atualização v2.4.0 — cliente anexa o comprovante após pagar a OC. Rode no SQL Editor (banco que já tem o 02_ordens_compra).
-- =====================================================================
-- Cliente anexa o comprovante depois de pagar a OC (v2.4.0)
-- - cliente da obra lança o pagamento de uma OC emitida, sempre com comprovante
-- - o pagamento fica marcado como "enviado pelo cliente"; só o gestor edita/exclui
-- =====================================================================

alter table public.oc_pagamentos add column if not exists enviado_por_cliente boolean not null default false;

create or replace function public.tg_oc_pag_origem()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.enviado_por_cliente := coalesce(public.current_app_role() = 'cliente', false);
  if new.enviado_por_cliente then
    new.comprovado := true;            -- comprovante anexado = pagamento comprovado
    new.created_by := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists oc_pagamentos_origem on public.oc_pagamentos;
create trigger oc_pagamentos_origem before insert on public.oc_pagamentos
  for each row execute function public.tg_oc_pag_origem();

-- cliente só insere: OC emitida que ele enxerga, comprovante na pasta daquela OC
drop policy if exists oc_pag_insert_cliente on public.oc_pagamentos;
create policy oc_pag_insert_cliente on public.oc_pagamentos for insert to authenticated
  with check (
    public.current_app_role() = 'cliente'
    and comprovante_path is not null
    and exists (select 1 from public.ordens_compra o
                 where o.id = oc_id and o.situacao = 'emitida'
                   and comprovante_path like o.obra_id::text || '/oc/' || o.id::text || '/%')
  );

-- Storage: cliente envia comprovante só para obras/{obra}/oc/{oc}/ de uma OC que ele vê
drop policy if exists "obras: upload por quem edita a obra" on storage.objects;
create policy "obras: upload por quem edita a obra" on storage.objects for insert to authenticated
  with check (bucket_id = 'obras' and (
    (public.can_edit_obra(public.try_uuid((storage.foldername(name))[1]))
       and ((storage.foldername(name))[2] is distinct from 'oc' or public.is_gestor()))
    or ((storage.foldername(name))[2] = 'oc' and public.current_app_role() = 'cliente'
       and exists (select 1 from public.ordens_compra o              -- RLS: só OC emitida da obra dele
                    where o.id = public.try_uuid((storage.foldername(name))[3])
                      and o.obra_id = public.try_uuid((storage.foldername(name))[1])))
  ));
