-- Testes da migration 016 (vídeos com IA). Banco LOCAL descartável.
\set QUIET 1
insert into auth.users values ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000e2'), ('00000000-0000-0000-0000-0000000000e3');
create or replace function pg_temp.como(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); end $$;

set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
insert into public.workspaces (nome) values ('WS teste E') returning id as ws \gset
insert into public.workspace_membros (workspace_id, usuario_id, papel) values (:'ws', '00000000-0000-0000-0000-0000000000e3', 'leitor');
insert into public.produtos (workspace_id, nome, plataforma) values (:'ws', 'P', 'shopee') returning id as prod \gset
insert into public.roteiros (workspace_id, produto_id, gancho, corpo, descricao, hashtags, avisos, duracao_estimada_segundos)
  values (:'ws', :'prod', 'g', 'c', 'd', '{#a,#b}', '["aviso"]', 22.4) returning id as rot \gset
select 'roteiro com descricao/hashtags: ' || case when hashtags = '{#a,#b}' and duracao_estimada_segundos = 22.4 then 'OK' else 'FALHA' end from public.roteiros;
insert into public.videos (workspace_id, roteiro_id, status, arquivos) values (:'ws', :'rot', 'aguardando_montagem', '{"narracao":"x"}') returning id as vid \gset
select 'status aguardando_montagem: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.videos where status = 'aguardando_montagem';
\echo 'Esperado ERRO (pronto sem arquivo):'
update public.videos set status = 'pronto' where id = :'vid';
update public.videos set status = 'pronto', storage_path = :'ws' || '/' || :'vid' || '/video.mp4' where id = :'vid';
select 'video montado registrado: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from public.videos where status = 'pronto';

-- Storage: dono/editor envia na pasta do workspace; leitor e de fora não
insert into storage.objects (bucket_id, name) values ('videos-renderizados', :'ws' || '/' || :'vid' || '/video.mp4');
select 'editor enviou video: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from storage.objects;
select pg_temp.como('00000000-0000-0000-0000-0000000000e3');
\echo 'Esperado ERRO (leitor enviando):'
insert into storage.objects (bucket_id, name) values ('videos-renderizados', :'ws' || '/x/leitor.mp4');
select 'leitor ve o video: ' || case when count(*) = 1 then 'OK' else 'FALHA' end from storage.objects;
select pg_temp.como('00000000-0000-0000-0000-0000000000e2');
\echo 'Esperado ERRO (de fora enviando):'
insert into storage.objects (bucket_id, name) values ('videos-renderizados', :'ws' || '/x/intruso.mp4');
select 'de fora nao ve: ' || case when count(*) = 0 then 'OK' else 'FALHA' end from storage.objects;
reset role;
select 'bucket aceita wav/vtt/json/webm: ' || case when allowed_mime_types @> array['audio/wav','text/vtt','application/json','video/webm'] then 'OK' else 'FALHA' end
  from storage.buckets where id = 'videos-renderizados';
