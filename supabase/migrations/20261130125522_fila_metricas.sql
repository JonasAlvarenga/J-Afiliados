-- =====================================================================
-- J Afiliados — 005: fila de tarefas, métricas e pedidos de afiliado.
-- A fila é uma tabela comum (visível no painel) consumida pelo backend
-- com FOR UPDATE SKIP LOCKED. pg_cron/pgmq entram depois, sem quebrar.
-- =====================================================================

create table public.fila_tarefas (
  id               bigint generated always as identity primary key,
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  tipo             text not null check (tipo in (
                     'gerar_roteiro', 'renderizar_video', 'gerar_legenda', 'notificar_publicacao',
                     'publicar', 'coletar_metricas', 'sincronizar_pedidos', 'renovar_token')),
  referencia_tipo  text check (referencia_tipo in ('produto', 'roteiro', 'video', 'publicacao', 'conta_tiktok')),
  referencia_id    uuid,
  payload          jsonb not null default '{}'::jsonb,
  status           text not null default 'pendente' check (status in ('pendente', 'processando', 'concluida', 'falhou', 'cancelada')),
  prioridade       smallint not null default 5 check (prioridade between 1 and 9),
  tentativas       smallint not null default 0 check (tentativas >= 0),
  max_tentativas   smallint not null default 5 check (max_tentativas between 1 and 20),
  executar_em      timestamptz not null default now(),
  travada_em       timestamptz,
  travada_por      text,
  concluida_em     timestamptz,
  ultimo_erro      text,
  criado_por       uuid default auth.uid() references auth.users (id) on delete set null,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  check ((referencia_tipo is null) = (referencia_id is null))
);
create index fila_tarefas_pendentes_idx on public.fila_tarefas (prioridade, executar_em) where status = 'pendente';
create index fila_tarefas_workspace_idx on public.fila_tarefas (workspace_id, status, criado_em desc);
create index fila_tarefas_referencia_idx on public.fila_tarefas (referencia_tipo, referencia_id);
create index fila_tarefas_criado_por_idx on public.fila_tarefas (criado_por);

create trigger fila_tarefas_atualizado_em before update on public.fila_tarefas
  for each row execute function private.definir_atualizado_em();

-- Membros leem e enfileiram; processamento é do backend.
select private.aplicar_rls_padrao('public.fila_tarefas', 'fila');
-- Ao enfileirar pelo painel, só pode nascer "pendente" e sem trava.
drop policy fila_tarefas_insert on public.fila_tarefas;
create policy fila_tarefas_insert on public.fila_tarefas
  for insert to authenticated
  with check (
    private.pode_editar(workspace_id)
    and status = 'pendente' and tentativas = 0
    and travada_em is null and concluida_em is null
    and criado_por = (select auth.uid())
  );

-- Pega N tarefas vencidas, marcando-as como "processando". Só backend.
create or replace function public.backend_pegar_tarefas(p_limite integer default 10, p_worker text default 'edge')
returns setof public.fila_tarefas
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return query
  update public.fila_tarefas f
     set status = 'processando', travada_em = now(), travada_por = p_worker,
         tentativas = f.tentativas + 1
   where f.id in (
     select id from public.fila_tarefas
      where status = 'pendente' and executar_em <= now()
      order by prioridade, executar_em
      limit greatest(1, least(p_limite, 100))
      for update skip locked)
  returning f.*;
end;
$$;

-- Conclui ou reagenda (backoff exponencial) uma tarefa. Só backend.
create or replace function public.backend_finalizar_tarefa(p_id bigint, p_sucesso boolean, p_erro text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.fila_tarefas
     set status = case
                    when p_sucesso then 'concluida'
                    when tentativas >= max_tentativas then 'falhou'
                    else 'pendente' end,
         concluida_em = case when p_sucesso then now() else null end,
         executar_em = case when p_sucesso then executar_em
                            else now() + make_interval(secs => least(3600, 30 * power(2, tentativas))::int) end,
         ultimo_erro = case when p_sucesso then null else left(p_erro, 2000) end,
         travada_em = null, travada_por = null
   where id = p_id and status = 'processando';
end;
$$;

revoke all on function public.backend_pegar_tarefas(integer, text) from public, anon, authenticated;
revoke all on function public.backend_finalizar_tarefa(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.backend_pegar_tarefas(integer, text) to service_role;
grant execute on function public.backend_finalizar_tarefa(bigint, boolean, text) to service_role;

-- ---------------------------------------------------------------------
-- Métricas: uma linha por coleta (série temporal por publicação)
-- ---------------------------------------------------------------------
create table public.metricas_publicacao (
  id                  bigint generated always as identity primary key,
  workspace_id        uuid not null references public.workspaces (id) on delete cascade,
  publicacao_id       uuid not null,
  coletado_em         timestamptz not null default now(),
  visualizacoes       bigint check (visualizacoes is null or visualizacoes >= 0),
  curtidas            bigint check (curtidas is null or curtidas >= 0),
  comentarios         bigint check (comentarios is null or comentarios >= 0),
  compartilhamentos   bigint check (compartilhamentos is null or compartilhamentos >= 0),
  fonte               text not null check (fonte in ('api_display', 'api_tiktok_shop', 'manual', 'csv')),
  criado_em           timestamptz not null default now(),
  unique (publicacao_id, coletado_em, fonte),
  foreign key (publicacao_id, workspace_id) references public.publicacoes (id, workspace_id) on delete cascade
);
create index metricas_publicacao_ws_idx on public.metricas_publicacao (publicacao_id, workspace_id);
create index metricas_publicacao_workspace_idx on public.metricas_publicacao (workspace_id, coletado_em desc);

select private.aplicar_rls_padrao('public.metricas_publicacao', 'edicao');  -- permite lançamento manual

-- ---------------------------------------------------------------------
-- Pedidos de afiliado = comissão efetivamente gerada
-- ---------------------------------------------------------------------
create table public.pedidos_afiliado (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null references public.workspaces (id) on delete cascade,
  produto_id            uuid,
  publicacao_id         uuid,
  pedido_externo_id     text not null,
  fonte                 text not null check (fonte in ('api_tiktok_shop', 'csv', 'manual')),
  data_pedido           timestamptz not null,
  valor_venda_centavos  bigint check (valor_venda_centavos is null or valor_venda_centavos >= 0),
  comissao_centavos     bigint check (comissao_centavos is null or comissao_centavos >= 0),
  moeda                 char(3) not null default 'BRL',
  status                text not null default 'pendente' check (status in ('pendente', 'confirmado', 'pago', 'cancelado', 'devolvido')),
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  unique (workspace_id, fonte, pedido_externo_id),
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete set null (produto_id),
  foreign key (publicacao_id, workspace_id) references public.publicacoes (id, workspace_id) on delete set null (publicacao_id)
);
create index pedidos_afiliado_produto_idx on public.pedidos_afiliado (produto_id, workspace_id);
create index pedidos_afiliado_publicacao_idx on public.pedidos_afiliado (publicacao_id, workspace_id);
create index pedidos_afiliado_data_idx on public.pedidos_afiliado (workspace_id, data_pedido desc);

create trigger pedidos_afiliado_atualizado_em before update on public.pedidos_afiliado
  for each row execute function private.definir_atualizado_em();

select private.aplicar_rls_padrao('public.pedidos_afiliado', 'edicao');  -- permite importação CSV pelo painel
