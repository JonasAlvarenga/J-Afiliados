-- =====================================================================
-- J Afiliados — 007: buckets privados do Storage.
-- Convenção de caminho: <workspace_id>/<qualquer coisa>
-- Acesso de leitura ao frontend somente via URL assinada de curta
-- duração; vídeos renderizados são gravados pelo backend.
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('midias-produtos', 'midias-produtos', false, 52428800,
     array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime']),
  ('videos-renderizados', 'videos-renderizados', false, 524288000,
     array['video/mp4', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create or replace function private.workspace_do_caminho(p_nome text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return (split_part(p_nome, '/', 1))::uuid;
exception when others then
  return null;
end;
$$;
grant execute on function private.workspace_do_caminho(text) to authenticated;

-- Mídias de produto: membros leem; dono/editor enviam, trocam, apagam.
create policy "ja_midias_select" on storage.objects for select to authenticated
  using (bucket_id = 'midias-produtos' and private.eh_membro(private.workspace_do_caminho(name)));
create policy "ja_midias_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'midias-produtos' and private.pode_editar(private.workspace_do_caminho(name)));
create policy "ja_midias_update" on storage.objects for update to authenticated
  using (bucket_id = 'midias-produtos' and private.pode_editar(private.workspace_do_caminho(name)))
  with check (bucket_id = 'midias-produtos' and private.pode_editar(private.workspace_do_caminho(name)));
create policy "ja_midias_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'midias-produtos' and private.pode_editar(private.workspace_do_caminho(name)));

-- Vídeos renderizados: membros só leem (para baixar e publicar).
create policy "ja_videos_select" on storage.objects for select to authenticated
  using (bucket_id = 'videos-renderizados' and private.eh_membro(private.workspace_do_caminho(name)));
