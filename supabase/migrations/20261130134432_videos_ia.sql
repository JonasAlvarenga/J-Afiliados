-- =====================================================================
-- J Afiliados — 016: ajustes mínimos para a produção de vídeos com IA.
-- Só acrescenta o que não existia; nada é recriado.
-- =====================================================================

-- Roteiro: descrição do post, hashtags sugeridas, avisos do verificador
-- de conteúdo e duração estimada da fala.
alter table public.roteiros
  add column descricao text check (descricao is null or char_length(descricao) <= 2200),
  add column hashtags text[] not null default '{}',
  add column avisos jsonb not null default '[]'::jsonb check (jsonb_typeof(avisos) = 'array'),
  add column duracao_estimada_segundos numeric(5, 1) check (duracao_estimada_segundos is null or duracao_estimada_segundos > 0);

-- Vídeo: arquivos intermediários (narração, legendas, plano de montagem)
-- e novo estado entre "narração pronta" e "vídeo montado".
alter table public.videos
  add column arquivos jsonb not null default '{}'::jsonb check (jsonb_typeof(arquivos) = 'object');
alter table public.videos drop constraint videos_status_check;
alter table public.videos add constraint videos_status_check
  check (status in ('pendente', 'aguardando_montagem', 'renderizando', 'pronto', 'falhou', 'arquivado'));

-- Bucket de vídeos passa a aceitar os arquivos intermediários.
update storage.buckets
   set allowed_mime_types = array['video/mp4', 'video/webm', 'image/jpeg', 'image/png',
                                  'audio/wav', 'audio/x-wav', 'text/vtt', 'application/json']
 where id = 'videos-renderizados';

-- A montagem acontece no navegador de quem revisa: dono/editor envia o
-- vídeo final para a pasta do próprio workspace.
create policy "ja_videos_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'videos-renderizados' and private.pode_editar(private.workspace_do_caminho(name)));
create policy "ja_videos_update" on storage.objects for update to authenticated
  using (bucket_id = 'videos-renderizados' and private.pode_editar(private.workspace_do_caminho(name)))
  with check (bucket_id = 'videos-renderizados' and private.pode_editar(private.workspace_do_caminho(name)));
create policy "ja_videos_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'videos-renderizados' and private.pode_editar(private.workspace_do_caminho(name)));
