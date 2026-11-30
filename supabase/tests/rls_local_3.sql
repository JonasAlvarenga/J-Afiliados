-- Testes da migration 015 (integrações, seleção de candidato, comparação). Banco LOCAL descartável.
\set QUIET 1
insert into auth.users values ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000d2'), ('00000000-0000-0000-0000-0000000000d3');
create or replace function pg_temp.como(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); end $$;

set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-0000000000d1');
insert into public.workspaces (nome) values ('WS teste D') returning id as ws \gset
-- d3 entra como leitor
insert into public.workspace_membros (workspace_id, usuario_id, papel) values (:'ws', '00000000-0000-0000-0000-0000000000d3', 'leitor');

-- Credenciais: só backend
\echo 'Esperado ERRO (usuario gravando integracao):'
insert into public.integracoes (workspace_id, tipo, plataforma) values (:'ws', 'shopee_affiliate_api', 'shopee');
\echo 'Esperado ERRO (usuario chamando backend de credencial):'
select public.backend_obter_credencial_integracao(:'ws', 'shopee_affiliate_api');
reset role; set role service_role;
select public.backend_salvar_credencial_integracao(:'ws', 'shopee_affiliate_api', '{"app_id":"123456","secret":"segredo-1"}', '12…56', '00000000-0000-0000-0000-0000000000d1') is not null as ok \gset
select public.backend_salvar_credencial_integracao(:'ws', 'shopee_affiliate_api', '{"app_id":"123456","secret":"segredo-2"}', '12…56', '00000000-0000-0000-0000-0000000000d1');
select 'credencial atualizada: ' || case when public.backend_obter_credencial_integracao(:'ws', 'shopee_affiliate_api')->>'secret' = 'segredo-2'
  then 'OK' else 'FALHA' end;
reset role;
select 'um unico segredo no vault: ' || case when (select count(*) from vault.secrets) = 1 then 'OK' else 'FALHA' end;
set role authenticated;
select 'integracao visivel sem segredo: ' || case when count(*) = 1 and bool_and(identificador_mascara = '12…56') then 'OK' else 'FALHA' end from public.integracoes;
\echo 'Esperado ERRO (ler credencial privada):'
select * from private.credenciais_integracao;

-- Pesquisa com 2 coletas do mesmo produto
insert into public.pesquisas_produtos (workspace_id, plataforma, fonte_dados) values (:'ws', 'shopee', 'manual') returning id as p1 \gset
insert into public.candidatos_produto (workspace_id, pesquisa_id, plataforma, id_externo, nome, preco_centavos, taxa_comissao_percentual, link_afiliado, url, coletado_em)
  values (:'ws', :'p1', 'shopee', 'item-9', 'Produto X', 10000, 10, 'https://s.shopee.com.br/x', 'https://shopee.com.br/x', now() - interval '2 days');
insert into public.pesquisas_produtos (workspace_id, plataforma, fonte_dados) values (:'ws', 'shopee', 'manual') returning id as p2 \gset
insert into public.candidatos_produto (workspace_id, pesquisa_id, plataforma, id_externo, nome, preco_centavos, taxa_comissao_percentual, link_afiliado, url)
  values (:'ws', :'p2', 'shopee', 'item-9', 'Produto X', 8000, 12, 'https://s.shopee.com.br/x', 'https://shopee.com.br/x') returning id as cand \gset

select 'comparacao historica: ' || case when vezes_encontrado = 2 and preco_atual_centavos = 8000
  and preco_primeira_coleta_centavos = 10000 and variacao_preco_percentual = -20.00 and taxa_atual_percentual = 12 then 'OK' else 'FALHA' end
  from public.vw_comparacao_candidatos;

-- Leitor não seleciona
select pg_temp.como('00000000-0000-0000-0000-0000000000d3');
\echo 'Esperado ERRO (leitor selecionando):'
select public.selecionar_candidato(:'cand');
-- Usuário de fora não enxerga o candidato
select pg_temp.como('00000000-0000-0000-0000-0000000000d2');
\echo 'Esperado ERRO (de fora selecionando):'
select public.selecionar_candidato(:'cand');

-- Dono seleciona: cria produto, link e comissão com dados da fonte
select pg_temp.como('00000000-0000-0000-0000-0000000000d1');
select public.selecionar_candidato(:'cand') as prod \gset
select 'produto criado da pesquisa: ' || case when count(*) = 1 and bool_and(preco_centavos = 8000 and id_externo = 'item-9' and plataforma = 'shopee') then 'OK' else 'FALHA' end from public.produtos;
select 'link de afiliado criado: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.links_afiliado;
select 'comissao registrada: ' || case when count(*) = 1 and bool_and(taxa_percentual = 12) then 'OK' else 'FALHA' end from public.comissoes;
select 'selecao idempotente: ' || case when public.selecionar_candidato(:'cand') = :'prod' and (select count(*) from public.produtos) = 1 then 'OK' else 'FALHA' end;

-- Nova pesquisa com taxa diferente: reaproveita produto, fecha comissão anterior
insert into public.pesquisas_produtos (workspace_id, plataforma, fonte_dados) values (:'ws', 'shopee', 'manual') returning id as p3 \gset
insert into public.candidatos_produto (workspace_id, pesquisa_id, plataforma, id_externo, nome, preco_centavos, taxa_comissao_percentual, link_afiliado)
  values (:'ws', :'p3', 'shopee', 'item-9', 'Produto X', 7500, 15, 'https://s.shopee.com.br/x') returning id as cand3 \gset
select public.selecionar_candidato(:'cand3');
select 'mesmo produto reaproveitado: ' || case when (select count(*) from public.produtos) = 1 then 'OK' else 'FALHA' end;
select 'comissao anterior encerrada: ' || case when count(*) filter (where valido_ate is null) = 1 and count(*) = 2 then 'OK' else 'FALHA' end from public.comissoes;
select 'link nao duplicado: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.links_afiliado;
select 'historico de preco do produto: ' || case when count(*) = 2 then 'OK' else 'FALHA' end from public.historico_precos;

-- Exclusão da integração apaga o segredo
reset role;
delete from public.integracoes;
select 'segredo apagado com a integracao: ' || case when (select count(*) from vault.secrets) = 0 then 'OK' else 'FALHA' end;
