-- =====================================================================
-- J Afiliados — 003: contas TikTok conectadas e credenciais.
-- Tokens NUNCA ficam em tabela pública: vão criptografados para o
-- Supabase Vault, e só o mapeamento (ids do Vault) fica no schema
-- "private", que a API não expõe. Leitura/escrita apenas via
-- service_role (Edge Functions). O frontend nunca vê token algum.
-- =====================================================================

create table public.contas_tiktok (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  tipo              text not null check (tipo in ('content_posting', 'shop_creator')),
  open_id           text not null,           -- identificador oficial da conta no app
  nome_exibicao     text,
  escopos           text[] not null default '{}',
  status            text not null default 'ativa' check (status in ('ativa', 'expirada', 'revogada', 'erro')),
  token_expira_em   timestamptz,
  ultimo_erro       text,
  conectado_por     uuid references auth.users (id) on delete set null,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, tipo, open_id)
);
create index contas_tiktok_conectado_por_idx on public.contas_tiktok (conectado_por);

create trigger contas_tiktok_atualizado_em before update on public.contas_tiktok
  for each row execute function private.definir_atualizado_em();

-- Membros veem quais contas estão conectadas; quem grava é o backend
-- após o OAuth. O dono pode desconectar (delete) pelo painel.
select private.aplicar_rls_padrao('public.contas_tiktok', 'leitura');
grant delete on public.contas_tiktok to authenticated;
create policy contas_tiktok_delete on public.contas_tiktok
  for delete to authenticated using (private.eh_dono(workspace_id));

-- ---------------------------------------------------------------------
-- Credenciais: somente ids de segredos do Vault, no schema private.
-- ---------------------------------------------------------------------
create table private.credenciais (
  conta_id                 uuid primary key references public.contas_tiktok (id) on delete cascade,
  vault_access_token_id    uuid not null,
  vault_refresh_token_id   uuid,
  atualizado_em            timestamptz not null default now()
);
alter table private.credenciais enable row level security;  -- sem políticas: nega tudo exceto service_role
revoke all on private.credenciais from public, anon, authenticated;
grant select, insert, update, delete on private.credenciais to service_role;

-- Grava/atualiza tokens no Vault. Chamada apenas pelo backend.
create or replace function private.salvar_credenciais(
  p_conta_id uuid,
  p_access_token text,
  p_refresh_token text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_atual private.credenciais%rowtype;
  v_access uuid;
  v_refresh uuid;
begin
  select * into v_atual from private.credenciais where conta_id = p_conta_id;

  if found then
    perform vault.update_secret(v_atual.vault_access_token_id, p_access_token);
    v_access := v_atual.vault_access_token_id;
    if p_refresh_token is not null then
      if v_atual.vault_refresh_token_id is not null then
        perform vault.update_secret(v_atual.vault_refresh_token_id, p_refresh_token);
        v_refresh := v_atual.vault_refresh_token_id;
      else
        v_refresh := vault.create_secret(p_refresh_token, 'tiktok_refresh_' || p_conta_id::text);
      end if;
    else
      v_refresh := v_atual.vault_refresh_token_id;
    end if;
    update private.credenciais
       set vault_access_token_id = v_access,
           vault_refresh_token_id = v_refresh,
           atualizado_em = now()
     where conta_id = p_conta_id;
  else
    v_access := vault.create_secret(p_access_token, 'tiktok_access_' || p_conta_id::text);
    if p_refresh_token is not null then
      v_refresh := vault.create_secret(p_refresh_token, 'tiktok_refresh_' || p_conta_id::text);
    end if;
    insert into private.credenciais (conta_id, vault_access_token_id, vault_refresh_token_id)
    values (p_conta_id, v_access, v_refresh);
  end if;
end;
$$;

-- Lê tokens descriptografados. Chamada apenas pelo backend.
create or replace function private.obter_credenciais(p_conta_id uuid)
returns table (access_token text, refresh_token text)
language sql
security definer
set search_path = ''
as $$
  select
    (select ds.decrypted_secret from vault.decrypted_secrets ds where ds.id = c.vault_access_token_id),
    (select ds.decrypted_secret from vault.decrypted_secrets ds where ds.id = c.vault_refresh_token_id)
  from private.credenciais c
  where c.conta_id = p_conta_id;
$$;

-- Ao excluir a conta, apaga os segredos correspondentes no Vault.
create or replace function private.apagar_segredos_credencial()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets
   where id in (old.vault_access_token_id, old.vault_refresh_token_id);
  return old;
end;
$$;
create trigger credenciais_apagar_segredos after delete on private.credenciais
  for each row execute function private.apagar_segredos_credencial();

revoke all on function private.salvar_credenciais(uuid, text, text) from public, anon, authenticated;
revoke all on function private.obter_credenciais(uuid) from public, anon, authenticated;
revoke all on function private.apagar_segredos_credencial() from public, anon, authenticated;
grant execute on function private.salvar_credenciais(uuid, text, text) to service_role;
grant execute on function private.obter_credenciais(uuid) to service_role;

-- Pontos de entrada RPC para as Edge Functions (supabase-js só chama
-- funções do schema public). Execução liberada SOMENTE ao service_role:
-- anon e authenticated recebem "permission denied".
create or replace function public.backend_salvar_credenciais(
  p_conta_id uuid, p_access_token text, p_refresh_token text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.salvar_credenciais(p_conta_id, p_access_token, p_refresh_token); $$;

create or replace function public.backend_obter_credenciais(p_conta_id uuid)
returns table (access_token text, refresh_token text)
language sql
security invoker
set search_path = ''
as $$ select * from private.obter_credenciais(p_conta_id); $$;

revoke all on function public.backend_salvar_credenciais(uuid, text, text) from public, anon, authenticated;
revoke all on function public.backend_obter_credenciais(uuid) from public, anon, authenticated;
grant execute on function public.backend_salvar_credenciais(uuid, text, text) to service_role;
grant execute on function public.backend_obter_credenciais(uuid) to service_role;
