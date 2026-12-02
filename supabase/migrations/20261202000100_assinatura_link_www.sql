-- Assinatura "by: efcsys" passa a apontar para https://www.efcsys.com
alter table public.empresa_config alter column assinatura_link set default 'https://www.efcsys.com';
update public.empresa_config
   set assinatura_link = 'https://www.efcsys.com'
 where assinatura_link in ('https://efcsys.com', 'http://efcsys.com', 'https://efcsys.com/', 'efcsys.com');
