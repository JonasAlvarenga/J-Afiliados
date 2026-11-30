-- =====================================================================
-- J Afiliados — 010: correção da política de leitura de workspaces.
-- INSERT ... RETURNING (usado pelo supabase-js em .insert().select())
-- avalia a política de SELECT antes do trigger AFTER que torna o
-- criador "dono". Resultado: o criador não conseguia criar o próprio
-- workspace pelo app. Agora o criador sempre enxerga o que criou.
-- =====================================================================
drop policy workspaces_select on public.workspaces;
create policy workspaces_select on public.workspaces
  for select to authenticated
  using (criado_por = (select auth.uid()) or private.eh_membro(id));
