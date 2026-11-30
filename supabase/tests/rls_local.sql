-- Testes de segurança no Postgres LOCAL descartável (dados de teste só
-- existem aqui e são apagados com o banco). Cada bloco imprime OK/FALHA.
\set ON_ERROR_STOP 0
\set QUIET 1
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

create or replace function pg_temp.como(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, false);
end $$;

-- Usuário A cria workspace e um produto de teste
set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-00000000000a');
insert into public.workspaces (nome) values ('WS teste A') returning id \gset ret_
select 'dono automatico: ' || case when count(*) = 1 then 'OK' else 'FALHA' end
  from public.workspace_membros where papel = 'dono';
select 'config padrao: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.configuracoes;
insert into public.produtos (workspace_id, nome, plataforma) select id, 'TESTE LOCAL', 'tiktok_shop' from public.workspaces;
select 'auditoria gravada: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.auditoria;

-- Usuário B não vê nada de A
select pg_temp.como('00000000-0000-0000-0000-00000000000b');
select 'B isolado: ' || case when (select count(*) from public.workspaces) = 0
  and (select count(*) from public.produtos) = 0 then 'OK' else 'FALHA' end;
-- B tenta inserir produto no workspace de A
reset role;
select id as ws_a from public.workspaces \gset
set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-00000000000b');
\echo 'Esperado ERRO (B escrevendo em A):'
insert into public.produtos (workspace_id, nome, plataforma) values (:'ws_a', 'invasao', 'shopee');

-- A não consegue publicar sem aprovação nem mexer em logs
select pg_temp.como('00000000-0000-0000-0000-00000000000a');
\echo 'Esperado ERRO (log por usuario):'
insert into public.logs_sistema (workspace_id, nivel, origem, mensagem) values (:'ws_a', 'info', 'x', 'y');
\echo 'Esperado ERRO (fila ja processando):'
insert into public.fila_tarefas (workspace_id, tipo, status) values (:'ws_a', 'publicar', 'processando');
insert into public.fila_tarefas (workspace_id, tipo) values (:'ws_a', 'gerar_roteiro');
select 'fila pendente aceita: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.fila_tarefas;

-- Credenciais e funções de backend inacessíveis ao frontend
\echo 'Esperado ERRO (ler credenciais):'
select * from private.credenciais;
\echo 'Esperado ERRO (rpc backend):'
select public.backend_obter_credenciais(gen_random_uuid());
\echo 'Esperado ERRO (pegar tarefas):'
select * from public.backend_pegar_tarefas(1);

\echo 'Esperado ERRO (truncate ignoraria RLS):'
truncate public.produtos cascade;

-- anon não lê nada
set role anon;
\echo 'Esperado ERRO (anon):'
select count(*) from public.produtos;

-- Backend (service_role): tokens no vault, fila
set role service_role;
insert into public.contas_tiktok (workspace_id, tipo, open_id) values (:'ws_a', 'content_posting', 'teste') returning id as conta \gset
select public.backend_salvar_credenciais(:'conta', 'tok-1', 'ref-1');
select public.backend_salvar_credenciais(:'conta', 'tok-2');
select 'token atualizado: ' || case when access_token = 'tok-2' and refresh_token = 'ref-1' then 'OK' else 'FALHA' end
  from public.backend_obter_credenciais(:'conta');
select 'pegar tarefa: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.backend_pegar_tarefas(5, 't');
select public.backend_finalizar_tarefa(id, false, 'erro teste') from public.fila_tarefas;
select 'reagendada com backoff: ' || case when status = 'pendente' and executar_em > now() then 'OK' else 'FALHA' end from public.fila_tarefas;

-- Membro vê a conta, mas nenhuma coluna de token existe nela
set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-00000000000a');
select 'conta visivel sem token: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.contas_tiktok;

-- Publicação aprovada sem aprovador deve falhar
reset role;
insert into public.roteiros (workspace_id, produto_id, gancho, corpo)
  select workspace_id, id, 'g', 'c' from public.produtos returning id as rot \gset
insert into public.videos (workspace_id, roteiro_id) values (:'ws_a', :'rot') returning id as vid \gset
\echo 'Esperado ERRO (agendar sem aprovacao):'
insert into public.publicacoes (workspace_id, video_id, status, agendado_para) values (:'ws_a', :'vid', 'agendado', now());

-- Excluir workspace apaga tudo em cascata, inclusive segredos do vault
delete from public.workspaces where id = :'ws_a';
select 'cascata completa: ' || case when (select count(*) from public.produtos) = 0
  and (select count(*) from private.credenciais) = 0
  and (select count(*) from vault.secrets) = 0 then 'OK' else 'FALHA' end;
