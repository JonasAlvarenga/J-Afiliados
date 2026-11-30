-- =====================================================================
-- J Afiliados — 008: privilégios explícitos por papel.
-- Projetos Supabase novos não concedem SELECT/INSERT/UPDATE/DELETE
-- automaticamente às tabelas criadas pelo role postgres, mas concedem
-- TRUNCATE/REFERENCES/TRIGGER/MAINTAIN — e TRUNCATE ignora RLS.
-- Aqui zeramos tudo e concedemos só o necessário. O RLS continua
-- decidindo QUAIS linhas cada usuário alcança.
-- =====================================================================

-- 1) Zera privilégios de anon e authenticated em todas as tabelas
revoke all on all tables in schema public from anon, authenticated;

-- 2) Backend (Edge Functions com service_role, que ignora RLS)
grant select, insert, update, delete on all tables in schema public to service_role;

-- 3) Usuário logado: só o que as políticas de RLS já preveem
grant select, insert, update, delete on
  public.workspaces, public.workspace_membros,
  public.lojas_origem, public.produtos, public.produto_midias,
  public.links_afiliado, public.comissoes,
  public.roteiros, public.videos, public.publicacoes, public.checklist_conformidade,
  public.metricas_publicacao, public.pedidos_afiliado, public.configuracoes
to authenticated;

grant select, delete on public.contas_tiktok to authenticated;     -- dono desconecta
grant select, insert on public.fila_tarefas to authenticated;      -- enfileirar
grant select on public.uso_ia, public.logs_sistema, public.auditoria to authenticated;

-- 4) Futuras tabelas criadas pelo postgres em public nascem sem acesso
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public grant select, insert, update, delete on tables to service_role;

-- 5) Funções internas não precisam ser executáveis por ninguém de fora
revoke all on function private.definir_atualizado_em() from public, anon, authenticated;
revoke all on function private.workspace_do_caminho(text) from public, anon;

-- 6) O helper de RLS passa a conceder os privilégios de cada modo,
--    para que migrations futuras já nasçam corretas.
create or replace function private.aplicar_rls_padrao(p_tabela regclass, p_modo text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  t text := p_tabela::text;
  n text := replace(split_part(p_tabela::text, '.', 2), '"', '');
begin
  if p_modo not in ('edicao', 'leitura', 'fila') then
    raise exception 'modo de RLS inválido: %', p_modo;
  end if;

  execute format('alter table %s enable row level security', t);
  execute format('revoke all on %s from anon, authenticated', t);
  execute format('grant select, insert, update, delete on %s to service_role', t);

  execute format(
    'create policy %I on %s for select to authenticated using (private.eh_membro(workspace_id))',
    n || '_select', t);

  if p_modo in ('edicao', 'fila') then
    execute format(
      'create policy %I on %s for insert to authenticated with check (private.pode_editar(workspace_id))',
      n || '_insert', t);
  end if;

  if p_modo = 'edicao' then
    execute format(
      'create policy %I on %s for update to authenticated using (private.pode_editar(workspace_id)) with check (private.pode_editar(workspace_id))',
      n || '_update', t);
    execute format(
      'create policy %I on %s for delete to authenticated using (private.pode_editar(workspace_id))',
      n || '_delete', t);
    execute format('grant select, insert, update, delete on %s to authenticated', t);
  elsif p_modo = 'fila' then
    execute format('grant select, insert on %s to authenticated', t);
  else
    execute format('grant select on %s to authenticated', t);
  end if;
end;
$$;
revoke all on function private.aplicar_rls_padrao(regclass, text) from public, anon, authenticated;
