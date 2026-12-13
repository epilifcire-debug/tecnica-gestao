-- OC de TESTE na obra que tem "teste" no nome.
-- Supabase → SQL Editor → cole tudo → Run. Pode rodar mais de uma vez (cria OC nova a cada vez).
-- Precisa ter rodado antes o sql/02_ordens_compra.sql.
do $$
declare
  v_obra uuid; v_nome text; v_qtd int; v_oc uuid; v_num int; v_ano int;
begin
  if to_regclass('public.ordens_compra') is null then
    raise exception 'Rode primeiro o sql/02_ordens_compra.sql (módulo de OCs ainda não instalado).';
  end if;

  select count(*) into v_qtd from public.obras where nome ilike '%teste%';
  if v_qtd = 0 then raise exception 'Nenhuma obra com "teste" no nome. Crie a obra no app ou ajuste o filtro.'; end if;
  if v_qtd > 1 then raise notice 'Achei % obras com "teste"; usando a mais recente.', v_qtd; end if;
  select id, nome into v_obra, v_nome from public.obras where nome ilike '%teste%' order by created_at desc limit 1;

  insert into public.ordens_compra (obra_id, situacao, fornecedor_nome, fornecedor_cnpj, objeto, data_emissao, data_compra,
    solicitante, forma_pagamento, dados_pagamento, local_utilizacao, status_pagamento, condicoes, observacoes)
  values (v_obra, 'emitida', 'Fornecedor Teste Materiais Ltda', '11222333000181', 'cimento, areia e tinta (TESTE)',
    current_date, current_date, 'Eric Filipe', 'Pix', 'Chave Pix: CNPJ do fornecedor', 'Canteiro da obra',
    'a_confirmar',
    E'Fornecer os materiais conforme quantidades e valores desta OC.\nEntrega no local de utilização, conferida pelo responsável da obra.\nNota fiscal em nome do comprador, com CNPJ informado.',
    'OC criada para teste do módulo — pode excluir depois.')
  returning id, numero, ano into v_oc, v_num, v_ano;

  insert into public.oc_itens (oc_id, ordem, descricao, unidade, quantidade, valor_unitario) values
    (v_oc, 0, 'Cimento CP II 50 kg', 'saco', 20, 38.90),
    (v_oc, 1, 'Areia média', 'm³', 3, 120.00),
    (v_oc, 2, 'Tinta acrílica branca 18 L', 'un.', 2, 289.90);

  -- pagamento parcial comprovado, para ver o saldo no PDF e no relatório
  insert into public.oc_pagamentos (oc_id, data, valor, comprovado, recebedor, observacao)
  values (v_oc, current_date, 500, true, 'Fornecedor Teste Materiais Ltda', 'Entrada (teste)');

  raise notice 'Criada OC %/% na obra "%" — total R$ %', lpad(v_num::text, 3, '0'), v_ano, v_nome,
    (select total from public.ordens_compra where id = v_oc);
end $$;
