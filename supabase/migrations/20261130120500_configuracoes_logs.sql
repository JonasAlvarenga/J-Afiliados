-- =====================================================================
-- J Afiliados — 006: configurações, uso de IA (custos), logs do
-- sistema e auditoria automática. Logs e auditoria são somente
-- leitura para membros e nunca guardam tokens.
-- =====================================================================

create table public.configuracoes (
  workspace_id            uuid primary key references public.workspaces (id) on delete cascade,
  fuso_horario            text not null default 'America/Sao_Paulo',
  idioma                  text not null default 'pt-BR',
  horarios_publicacao     jsonb not null default '[]'::jsonb,   -- ex.: [{"dia":1,"hora":"19:00"}]
  limite_posts_dia        smallint not null default 3 check (limite_posts_dia between 1 and 15),
  aprovacao_obrigatoria   boolean not null default true check (aprovacao_obrigatoria),  -- regra fixa do produto
  provedor_ia             text,
  provedor_voz            text,
  provedor_render         text,
  notificar_email         boolean not null default true,
  notificar_push          boolean not null default true,
  limite_gasto_mensal_usd numeric(10, 2) check (limite_gasto_mensal_usd is null or limite_gasto_mensal_usd >= 0),
  criado_em               timestamptz not null default now(),
  atualizado_em           timestamptz not null default now(),
  check (jsonb_typeof(horarios_publicacao) = 'array')
);
comment on column public.configuracoes.provedor_ia is 'Apenas o nome do provedor. Chaves de API ficam nos secrets das Edge Functions, nunca aqui.';

create trigger configuracoes_atualizado_em before update on public.configuracoes
  for each row execute function private.definir_atualizado_em();

select private.aplicar_rls_padrao('public.configuracoes', 'edicao');

-- Cria a configuração padrão junto com o workspace.
create or replace function private.criar_configuracao_padrao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.configuracoes (workspace_id) values (new.id);
  return new;
end;
$$;
revoke all on function private.criar_configuracao_padrao() from public, anon, authenticated;
create trigger workspaces_configuracao_padrao after insert on public.workspaces
  for each row execute function private.criar_configuracao_padrao();

-- ---------------------------------------------------------------------
-- Uso de IA e render (controle de custo)
-- ---------------------------------------------------------------------
create table public.uso_ia (
  id               bigint generated always as identity primary key,
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  servico          text not null check (servico in ('llm', 'tts', 'render', 'imagem', 'outro')),
  provedor         text not null,
  modelo           text,
  unidades         numeric(14, 4) not null default 0 check (unidades >= 0),
  unidade          text not null check (unidade in ('tokens', 'caracteres', 'segundos', 'minutos', 'creditos', 'chamadas')),
  custo_usd        numeric(12, 6) not null default 0 check (custo_usd >= 0),
  referencia_tipo  text,
  referencia_id    uuid,
  criado_em        timestamptz not null default now()
);
create index uso_ia_workspace_idx on public.uso_ia (workspace_id, criado_em desc);

select private.aplicar_rls_padrao('public.uso_ia', 'leitura');

-- ---------------------------------------------------------------------
-- Logs técnicos (gravados pelo backend)
-- ---------------------------------------------------------------------
create table public.logs_sistema (
  id             bigint generated always as identity primary key,
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  nivel          text not null check (nivel in ('debug', 'info', 'aviso', 'erro')),
  origem         text not null,          -- ex.: edge:publicar, worker:render
  mensagem       text not null check (char_length(mensagem) <= 4000),
  contexto       jsonb not null default '{}'::jsonb,
  tarefa_id      bigint references public.fila_tarefas (id) on delete set null,
  criado_em      timestamptz not null default now()
);
comment on table public.logs_sistema is 'Nunca gravar tokens, segredos ou dados pessoais em mensagem/contexto.';
create index logs_sistema_workspace_idx on public.logs_sistema (workspace_id, criado_em desc);
create index logs_sistema_erros_idx on public.logs_sistema (workspace_id, criado_em desc) where nivel = 'erro';
create index logs_sistema_tarefa_idx on public.logs_sistema (tarefa_id);

select private.aplicar_rls_padrao('public.logs_sistema', 'leitura');

-- ---------------------------------------------------------------------
-- Auditoria automática (imutável)
-- ---------------------------------------------------------------------
create table public.auditoria (
  id              bigint generated always as identity primary key,
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  ator            uuid,
  acao            text not null check (acao in ('INSERT', 'UPDATE', 'DELETE')),
  tabela          text not null,
  registro_id     text not null,
  dados_antes     jsonb,
  dados_depois    jsonb,
  criado_em       timestamptz not null default now()
);
create index auditoria_workspace_idx on public.auditoria (workspace_id, criado_em desc);
create index auditoria_registro_idx on public.auditoria (tabela, registro_id);

select private.aplicar_rls_padrao('public.auditoria', 'leitura');

create or replace function private.registrar_auditoria()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_linha jsonb := to_jsonb(coalesce(new, old));
begin
  -- Exclusão em cascata do workspace inteiro: não há onde registrar.
  if tg_op = 'DELETE' and not exists (
       select 1 from public.workspaces w where w.id = (v_linha ->> 'workspace_id')::uuid) then
    return old;
  end if;

  insert into public.auditoria (workspace_id, ator, acao, tabela, registro_id, dados_antes, dados_depois)
  values (
    (v_linha ->> 'workspace_id')::uuid,
    auth.uid(),
    tg_op,
    tg_table_name,
    coalesce(v_linha ->> 'id', v_linha ->> 'workspace_id'),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end;
$$;
revoke all on function private.registrar_auditoria() from public, anon, authenticated;

-- Auditoria nas tabelas de negócio (não em logs/métricas/fila, que são volumosas).
-- contas_tiktok não guarda tokens, então pode ser auditada com segurança.
create trigger auditoria_produtos after insert or update or delete on public.produtos
  for each row execute function private.registrar_auditoria();
create trigger auditoria_links_afiliado after insert or update or delete on public.links_afiliado
  for each row execute function private.registrar_auditoria();
create trigger auditoria_comissoes after insert or update or delete on public.comissoes
  for each row execute function private.registrar_auditoria();
create trigger auditoria_publicacoes after insert or update or delete on public.publicacoes
  for each row execute function private.registrar_auditoria();
create trigger auditoria_contas_tiktok after insert or update or delete on public.contas_tiktok
  for each row execute function private.registrar_auditoria();
create trigger auditoria_configuracoes after update on public.configuracoes
  for each row execute function private.registrar_auditoria();
