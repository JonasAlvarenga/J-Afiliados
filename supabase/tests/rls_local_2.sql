-- Testes das migrations 011–013 no Postgres LOCAL descartável.
-- Dados de teste existem só aqui. Cada linha imprime OK/FALHA ou o erro esperado.
\set QUIET 1
insert into auth.users values ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2');
create or replace function pg_temp.como(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); end $$;

set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-0000000000c1');
insert into public.workspaces (nome) values ('WS teste C') returning id as ws \gset

select 'plataformas visiveis: ' || case when count(*) = 3 then 'OK' else 'FALHA' end from public.plataformas;
\echo 'Esperado ERRO (usuario criando plataforma):'
insert into public.plataformas (codigo, nome) values ('xx', 'xx');
select '6 automacoes desligadas: ' || case when count(*) = 6 and bool_and(not ativa) then 'OK' else 'FALHA' end from public.automacoes;

-- Catálogo
insert into public.programas_afiliado (workspace_id, plataforma, nome) values (:'ws', 'shopee', 'Programa teste') returning id as prog \gset
insert into public.categorias (workspace_id, nome) values (:'ws', 'Categoria teste') returning id as cat \gset
\echo 'Esperado ERRO (categoria duplicada):'
insert into public.categorias (workspace_id, nome) values (:'ws', 'CATEGORIA TESTE');
insert into public.produtos (workspace_id, nome, plataforma, id_externo, programa_id, categoria_id, preco_centavos)
  values (:'ws', 'produto teste', 'shopee', 'ext-1', :'prog', :'cat', 1000) returning id as prod \gset
update public.produtos set preco_centavos = 900 where id = :'prod';
update public.produtos set nome = 'produto teste 2' where id = :'prod';
select 'historico de precos (2): ' || case when count(*) = 2 then 'OK' else 'FALHA' end from public.historico_precos;
select 'preco carimbado: ' || case when preco_atualizado_em is not null then 'OK' else 'FALHA' end from public.produtos;
\echo 'Esperado ERRO (usuario escrevendo historico):'
insert into public.historico_precos (workspace_id, produto_id, preco_centavos, fonte) values (:'ws', :'prod', 1, 'manual');
\echo 'Esperado ERRO (mesmo id externo duplicado):'
insert into public.produtos (workspace_id, nome, plataforma, id_externo) values (:'ws', 'dup', 'shopee', 'ext-1');

-- Pesquisa e candidatos
insert into public.pesquisas_produtos (workspace_id, plataforma, fonte_dados) values (:'ws', 'shopee', 'manual') returning id as pesq \gset
insert into public.candidatos_produto (workspace_id, pesquisa_id, plataforma, id_externo, nome, preco_centavos, taxa_comissao_percentual)
  values (:'ws', :'pesq', 'shopee', 'c-1', 'candidato', 5000, 12.5) returning id as cand \gset
select 'comissao estimada calculada: ' || case when comissao_estimada_centavos = 625 then 'OK' else 'FALHA' end from public.candidatos_produto;
insert into public.candidatos_produto (workspace_id, pesquisa_id, plataforma, id_externo, nome)
  values (:'ws', :'pesq', 'shopee', 'c-2', 'sem preco');
select 'sem preco nao inventa comissao: ' || case when comissao_estimada_centavos is null then 'OK' else 'FALHA' end
  from public.candidatos_produto where id_externo = 'c-2';
\echo 'Esperado ERRO (selecionado sem produto):'
update public.candidatos_produto set status = 'selecionado' where id = :'cand';
update public.candidatos_produto set status = 'selecionado', produto_id = :'prod' where id = :'cand';

-- Conteúdo, anti-duplicidade e eventos
insert into public.roteiros (workspace_id, produto_id, gancho, corpo) values (:'ws', :'prod', 'g', 'c') returning id as rot \gset
insert into public.videos (workspace_id, roteiro_id, hash_conteudo) values (:'ws', :'rot', repeat('a', 64)) returning id as vid \gset
\echo 'Esperado ERRO (video duplicado):'
insert into public.videos (workspace_id, roteiro_id, hash_conteudo) values (:'ws', :'rot', repeat('a', 64));
insert into public.publicacoes (workspace_id, video_id, produto_id) values (:'ws', :'vid', :'prod') returning id as pub \gset
\echo 'Esperado ERRO (mesmo video na fila 2x):'
insert into public.publicacoes (workspace_id, video_id) values (:'ws', :'vid');
update public.publicacoes set status = 'aguardando_aprovacao' where id = :'pub';
select 'eventos de publicacao (2): ' || case when count(*) = 2 then 'OK' else 'FALHA' end from public.publicacao_eventos;
insert into public.fila_tarefas (workspace_id, tipo, chave_dedup) values (:'ws', 'gerar_roteiro', 'roteiro:x');
\echo 'Esperado ERRO (tarefa duplicada):'
insert into public.fila_tarefas (workspace_id, tipo, chave_dedup) values (:'ws', 'gerar_roteiro', 'roteiro:x');

-- Cliques, pedidos, custos e relatórios
insert into public.links_afiliado (workspace_id, produto_id, url, programa_id) values (:'ws', :'prod', 'https://exemplo.invalid/l', :'prog') returning id as lnk \gset
insert into public.cliques_afiliado (workspace_id, link_id, data, cliques, fonte) values (:'ws', :'lnk', current_date, 7, 'manual');
insert into public.pedidos_afiliado (workspace_id, produto_id, plataforma, pedido_externo_id, fonte, data_pedido, valor_venda_centavos, comissao_centavos, status)
  values (:'ws', :'prod', 'shopee', 'p-1', 'manual', now(), 5000, 600, 'pago');
insert into public.custos_operacionais (workspace_id, descricao, categoria, valor_centavos, data) values (:'ws', 'teste', 'outro', 100, current_date);
select 'financeiro mensal: ' || case when comissao_recebida_centavos = 600 and custos_centavos = 100 and resultado_centavos = 500 then 'OK' else 'FALHA' end
  from public.vw_financeiro_mensal;
select 'desempenho produto: ' || case when cliques = 7 and vendas = 1 then 'OK' else 'FALHA' end
  from public.vw_desempenho_produto;
select 'desempenho diario: ' || case when sum(cliques) = 7 and sum(vendas) = 1 then 'OK' else 'FALHA' end
  from public.vw_desempenho_diario;

-- Outro usuário não vê nada pelas views
select pg_temp.como('00000000-0000-0000-0000-0000000000c2');
select 'B nao ve relatorios: ' || case when (select count(*) from public.vw_financeiro_mensal) = 0
  and (select count(*) from public.vw_desempenho_produto) = 0
  and (select count(*) from public.candidatos_produto) = 0 then 'OK' else 'FALHA' end;

-- Automações: reserva atômica e pausa geral
select pg_temp.como('00000000-0000-0000-0000-0000000000c1');
update public.automacoes set ativa = true where tipo = 'pesquisar_produtos';
select 'automacao agendada: ' || case when proxima_execucao_em is not null then 'OK' else 'FALHA' end
  from public.automacoes where tipo = 'pesquisar_produtos';
\echo 'Esperado ERRO (usuario reservando automacao):'
select * from public.backend_reservar_automacoes();
set role service_role;
select 'reserva 1x: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.backend_reservar_automacoes();
select 'sem reserva dupla: ' || case when count(*) = 0 then 'OK' else 'FALHA' end from public.backend_reservar_automacoes();
update public.automacoes set proxima_execucao_em = now() - interval '1 minute' where tipo = 'pesquisar_produtos';
update public.configuracoes set automacoes_pausadas = true;
select 'pausa geral respeitada: ' || case when count(*) = 0 then 'OK' else 'FALHA' end from public.backend_reservar_automacoes();
select 'tarefas pausadas: ' || case when count(*) = 0 then 'OK' else 'FALHA' end from public.backend_pegar_tarefas(10);
update public.configuracoes set automacoes_pausadas = false;
select 'retomada: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.backend_reservar_automacoes();
select 'execucoes registradas (2): ' || case when count(*) = 2 then 'OK' else 'FALHA' end from public.execucoes_automacao;
reset role;

-- Regressão (achada no banco real): inserir e mudar preço na MESMA transação
set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-0000000000c1');
begin;
insert into public.produtos (workspace_id, nome, plataforma, preco_centavos) values (:'ws', 'mesma transacao', 'tiktok_shop', 100) returning id as p2 \gset
update public.produtos set preco_centavos = 90 where id = :'p2';
commit;
select 'preco 2x na mesma transacao: ' || case when count(*) = 2 then 'OK' else 'FALHA' end from public.historico_precos where produto_id = :'p2';
reset role;
