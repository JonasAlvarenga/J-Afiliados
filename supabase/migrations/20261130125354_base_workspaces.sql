-- =====================================================================
-- J Afiliados — 001: base (schema privado, funções utilitárias,
-- workspaces e membros). Todo dado do sistema pertence a um workspace.
-- =====================================================================

-- Schema "private": NÃO é exposto pela API (Data API expõe só "public").
-- Guarda funções auxiliares de RLS e o mapeamento de credenciais.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Trigger genérico de atualizado_em
-- ---------------------------------------------------------------------
create or replace function private.definir_atualizado_em()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.atualizado_em := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Workspaces e membros
-- ---------------------------------------------------------------------
create table public.workspaces (
  id            uuid primary key default gen_random_uuid(),
  nome          text not null check (char_length(nome) between 1 and 120),
  criado_por    uuid not null default auth.uid() references auth.users (id) on delete restrict,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.workspaces is 'Conta/operação de afiliado. Base do isolamento por RLS.';

create table public.workspace_membros (
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  usuario_id    uuid not null references auth.users (id) on delete cascade,
  papel         text not null default 'editor' check (papel in ('dono', 'editor', 'leitor')),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  primary key (workspace_id, usuario_id)
);
create index workspace_membros_usuario_idx on public.workspace_membros (usuario_id);
create index workspaces_criado_por_idx on public.workspaces (criado_por);

create trigger workspaces_atualizado_em before update on public.workspaces
  for each row execute function private.definir_atualizado_em();
create trigger workspace_membros_atualizado_em before update on public.workspace_membros
  for each row execute function private.definir_atualizado_em();

-- ---------------------------------------------------------------------
-- Funções de RLS (security definer: leem workspace_membros sem
-- recursão de políticas). search_path vazio contra sequestro.
-- ---------------------------------------------------------------------
create or replace function private.eh_membro(p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_membros m
    where m.workspace_id = p_workspace
      and m.usuario_id = (select auth.uid())
  );
$$;

create or replace function private.pode_editar(p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_membros m
    where m.workspace_id = p_workspace
      and m.usuario_id = (select auth.uid())
      and m.papel in ('dono', 'editor')
  );
$$;

create or replace function private.eh_dono(p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_membros m
    where m.workspace_id = p_workspace
      and m.usuario_id = (select auth.uid())
      and m.papel = 'dono'
  );
$$;

revoke all on function private.eh_membro(uuid), private.pode_editar(uuid), private.eh_dono(uuid) from public, anon;
grant execute on function private.eh_membro(uuid), private.pode_editar(uuid), private.eh_dono(uuid) to authenticated, service_role;

-- Quem cria o workspace vira dono automaticamente.
create or replace function private.adicionar_criador_como_dono()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.workspace_membros (workspace_id, usuario_id, papel)
  values (new.id, new.criado_por, 'dono');
  return new;
end;
$$;
revoke all on function private.adicionar_criador_como_dono() from public, anon, authenticated;

create trigger workspaces_dono_inicial after insert on public.workspaces
  for each row execute function private.adicionar_criador_como_dono();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.workspaces enable row level security;
alter table public.workspace_membros enable row level security;

create policy workspaces_select on public.workspaces
  for select to authenticated using ((select private.eh_membro(id)));
create policy workspaces_insert on public.workspaces
  for insert to authenticated with check (criado_por = (select auth.uid()));
create policy workspaces_update on public.workspaces
  for update to authenticated using ((select private.eh_dono(id))) with check ((select private.eh_dono(id)));
create policy workspaces_delete on public.workspaces
  for delete to authenticated using ((select private.eh_dono(id)));

create policy membros_select on public.workspace_membros
  for select to authenticated using ((select private.eh_membro(workspace_id)));
create policy membros_insert on public.workspace_membros
  for insert to authenticated with check ((select private.eh_dono(workspace_id)));
create policy membros_update on public.workspace_membros
  for update to authenticated using ((select private.eh_dono(workspace_id))) with check ((select private.eh_dono(workspace_id)));
create policy membros_delete on public.workspace_membros
  for delete to authenticated using ((select private.eh_dono(workspace_id)));

-- anon nunca acessa nada deste sistema.
revoke all on public.workspaces, public.workspace_membros from anon;

-- ---------------------------------------------------------------------
-- Helper usado pelas próximas migrations para aplicar RLS padrão.
-- modo 'edicao'  : membros leem; dono/editor inserem, alteram, excluem.
-- modo 'leitura' : membros só leem; escrita apenas pelo backend
--                  (service_role nas Edge Functions, que ignora RLS).
-- modo 'fila'    : membros leem; dono/editor só inserem.
-- Executável apenas durante migrations (sem grant a ninguém).
-- ---------------------------------------------------------------------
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
  execute format('revoke all on %s from anon', t);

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
  else
    -- sem políticas de escrita = escrita negada para authenticated
    execute format('revoke insert, update, delete on %s from authenticated', t);
    if p_modo = 'fila' then
      execute format('grant insert on %s to authenticated', t);
    end if;
  end if;
end;
$$;
revoke all on function private.aplicar_rls_padrao(regclass, text) from public, anon, authenticated;
