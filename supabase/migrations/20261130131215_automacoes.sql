-- =====================================================================
-- J Afiliados — 012: automações (pausar/retomar), histórico de
-- execuções, histórico de status das publicações e proteção contra
-- duplicidade (vídeos, publicações e tarefas).
-- Toda automação nasce DESLIGADA: só roda depois que o usuário ativar.
-- =====================================================================

-- Chave geral de pausa + preferências de automação no workspace
alter table public.configuracoes
  add column automacoes_pausadas boolean not null default false,
  add column automacoes_pausadas_em timestamptz,
  add column plataformas_ativas text[] not null default '{}',
  add column categorias_ativas uuid[] not null default '{}',
  add column publicacoes_por_dia smallint not null default 1 check (publicacoes_por_dia between 1 and 15);

-- ---------------------------------------------------------------------
-- Automações por tipo
-- ---------------------------------------------------------------------
create table public.automacoes (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null references public.workspaces (id) on delete cascade,
  tipo                  text not null check (tipo in (
                          'pesquisar_produtos', 'gerar_roteiros', 'produzir_videos',
                          'preparar_publicacoes', 'coletar_metricas', 'sincronizar_pedidos')),
  ativa                 boolean not null default false,
  intervalo_minutos     integer not null default 1440 check (intervalo_minutos between 15 and 10080),
  janela_inicio         time,
  janela_fim            time,
  parametros            jsonb not null default '{}'::jsonb check (jsonb_typeof(parametros) = 'object'),
  ultima_execucao_em    timestamptz,
  proxima_execucao_em   timestamptz,
  pausada_em            timestamptz,
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, tipo),
  check ((janela_inicio is null) = (janela_fim is null))
);
create index automacoes_vencidas_idx on public.automacoes (proxima_execucao_em) where ativa;
create trigger automacoes_atualizado_em before update on public.automacoes
  for each row execute function private.definir_atualizado_em();
select private.aplicar_rls_padrao('public.automacoes', 'edicao');

-- Ao ativar/pausar, mantém pausada_em e agenda a próxima execução.
create or replace function private.ajustar_automacao()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.ativa and (tg_op = 'INSERT' or not old.ativa) then
    new.pausada_em := null;
    new.proxima_execucao_em := coalesce(new.proxima_execucao_em, now());
  elsif not new.ativa and (tg_op = 'INSERT' or old.ativa) then
    new.pausada_em := case when tg_op = 'UPDATE' then now() end;
    new.proxima_execucao_em := null;
  end if;
  return new;
end;
$$;
revoke all on function private.ajustar_automacao() from public, anon, authenticated;
create trigger automacoes_ajustar before insert or update of ativa on public.automacoes
  for each row execute function private.ajustar_automacao();

create or replace function private.carimbar_pausa_geral()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.automacoes_pausadas is distinct from old.automacoes_pausadas then
    new.automacoes_pausadas_em := case when new.automacoes_pausadas then now() end;
  end if;
  return new;
end;
$$;
revoke all on function private.carimbar_pausa_geral() from public, anon, authenticated;
create trigger configuracoes_pausa_geral before update of automacoes_pausadas on public.configuracoes
  for each row execute function private.carimbar_pausa_geral();

-- Cada workspace novo recebe as 6 automações, todas desligadas.
create or replace function private.criar_automacoes_padrao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.automacoes (workspace_id, tipo)
  select new.id, t
  from unnest(array['pesquisar_produtos', 'gerar_roteiros', 'produzir_videos',
                    'preparar_publicacoes', 'coletar_metricas', 'sincronizar_pedidos']) as t;
  return new;
end;
$$;
revoke all on function private.criar_automacoes_padrao() from public, anon, authenticated;
create trigger workspaces_automacoes_padrao after insert on public.workspaces
  for each row execute function private.criar_automacoes_padrao();

-- ---------------------------------------------------------------------
-- Histórico de execuções (gravado pelo backend)
-- ---------------------------------------------------------------------
create table public.execucoes_automacao (
  id                  bigint generated always as identity primary key,
  workspace_id        uuid not null references public.workspaces (id) on delete cascade,
  automacao_id        uuid not null,
  iniciada_em         timestamptz not null default now(),
  concluida_em        timestamptz,
  status              text not null default 'executando' check (status in ('executando', 'concluida', 'falhou', 'ignorada')),
  itens_processados   integer not null default 0 check (itens_processados >= 0),
  erro                text,
  detalhes            jsonb not null default '{}'::jsonb,
  foreign key (automacao_id, workspace_id) references public.automacoes (id, workspace_id) on delete cascade
);
create index execucoes_automacao_idx on public.execucoes_automacao (automacao_id, workspace_id, iniciada_em desc);
create index execucoes_automacao_workspace_idx on public.execucoes_automacao (workspace_id, iniciada_em desc);
select private.aplicar_rls_padrao('public.execucoes_automacao', 'leitura');

-- Reserva automações vencidas de forma atômica (sem execução dupla),
-- respeitando a pausa geral do workspace e a janela de horário. Só backend.
create or replace function public.backend_reservar_automacoes(p_limite integer default 20)
returns table (execucao_id bigint, automacao_id uuid, workspace_id uuid, tipo text, parametros jsonb)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with vencidas as (
    select a.id
      from public.automacoes a
      join public.configuracoes c on c.workspace_id = a.workspace_id
     where a.ativa
       and not c.automacoes_pausadas
       and a.proxima_execucao_em <= now()
       and (a.janela_inicio is null
            or (a.janela_inicio <= a.janela_fim
                and (now() at time zone c.fuso_horario)::time between a.janela_inicio and a.janela_fim)
            or (a.janela_inicio > a.janela_fim   -- janela que atravessa a meia-noite
                and ((now() at time zone c.fuso_horario)::time >= a.janela_inicio
                     or (now() at time zone c.fuso_horario)::time <= a.janela_fim)))
     order by a.proxima_execucao_em
     limit greatest(1, least(p_limite, 100))
     for update of a skip locked
  ), reservadas as (
    update public.automacoes a
       set ultima_execucao_em = now(),
           proxima_execucao_em = now() + make_interval(mins => a.intervalo_minutos)
      from vencidas v
     where a.id = v.id
    returning a.id, a.workspace_id, a.tipo, a.parametros
  ), execucoes as (
    insert into public.execucoes_automacao (workspace_id, automacao_id)
    select r.workspace_id, r.id from reservadas r
    returning id, execucoes_automacao.automacao_id
  )
  select e.id, r.id, r.workspace_id, r.tipo, r.parametros
    from reservadas r join execucoes e on e.automacao_id = r.id;
end;
$$;
revoke all on function public.backend_reservar_automacoes(integer) from public, anon, authenticated;
grant execute on function public.backend_reservar_automacoes(integer) to service_role;

-- ---------------------------------------------------------------------
-- Fila: chave anti-duplicidade e respeito à pausa geral
-- ---------------------------------------------------------------------
alter table public.fila_tarefas add column chave_dedup text check (chave_dedup is null or char_length(chave_dedup) <= 200);
create unique index fila_tarefas_dedup_idx on public.fila_tarefas (workspace_id, chave_dedup)
  where chave_dedup is not null and status in ('pendente', 'processando');
alter table public.fila_tarefas drop constraint fila_tarefas_tipo_check;
alter table public.fila_tarefas add constraint fila_tarefas_tipo_check check (tipo in (
  'pesquisar_produtos', 'gerar_roteiro', 'renderizar_video', 'gerar_legenda', 'notificar_publicacao',
  'publicar', 'coletar_metricas', 'sincronizar_pedidos', 'renovar_token'));
alter table public.fila_tarefas drop constraint fila_tarefas_referencia_tipo_check;
alter table public.fila_tarefas add constraint fila_tarefas_referencia_tipo_check check (referencia_tipo in (
  'produto', 'roteiro', 'video', 'publicacao', 'conta_tiktok', 'automacao', 'pesquisa'));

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
     select t.id from public.fila_tarefas t
       join public.configuracoes c on c.workspace_id = t.workspace_id
      where t.status = 'pendente' and t.executar_em <= now()
        and not c.automacoes_pausadas
      order by t.prioridade, t.executar_em
      limit greatest(1, least(p_limite, 100))
      for update of t skip locked)
  returning f.*;
end;
$$;
revoke all on function public.backend_pegar_tarefas(integer, text) from public, anon, authenticated;
grant execute on function public.backend_pegar_tarefas(integer, text) to service_role;

-- Tarefas travadas há muito tempo (worker caiu) voltam para a fila.
create or replace function public.backend_liberar_tarefas_travadas(p_minutos integer default 30)
returns integer
language sql
security invoker
set search_path = ''
as $$
  with liberadas as (
    update public.fila_tarefas
       set status = case when tentativas >= max_tentativas then 'falhou' else 'pendente' end,
           travada_em = null, travada_por = null,
           ultimo_erro = coalesce(ultimo_erro, 'tempo de processamento esgotado')
     where status = 'processando'
       and travada_em < now() - make_interval(mins => greatest(p_minutos, 5))
    returning 1)
  select count(*)::integer from liberadas;
$$;
revoke all on function public.backend_liberar_tarefas_travadas(integer) from public, anon, authenticated;
grant execute on function public.backend_liberar_tarefas_travadas(integer) to service_role;

-- ---------------------------------------------------------------------
-- Anti-duplicidade de conteúdo
-- ---------------------------------------------------------------------
-- Mesmo conteúdo (hash do roteiro+mídias+voz+template) não vira 2 vídeos.
alter table public.videos add column hash_conteudo text check (hash_conteudo is null or hash_conteudo ~ '^[0-9a-f]{64}$');
create unique index videos_hash_unico_idx on public.videos (workspace_id, hash_conteudo)
  where hash_conteudo is not null and status <> 'arquivado';

-- O mesmo vídeo não entra duas vezes na fila de publicação.
create unique index publicacoes_video_ativa_idx on public.publicacoes (video_id)
  where status not in ('cancelado', 'falhou');

-- ---------------------------------------------------------------------
-- Histórico de status das publicações
-- ---------------------------------------------------------------------
create table public.publicacao_eventos (
  id               bigint generated always as identity primary key,
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  publicacao_id    uuid not null,
  status_anterior  text,
  status_novo      text not null,
  ator             uuid,
  detalhe          text,
  criado_em        timestamptz not null default now(),
  foreign key (publicacao_id, workspace_id) references public.publicacoes (id, workspace_id) on delete cascade
);
create index publicacao_eventos_idx on public.publicacao_eventos (publicacao_id, workspace_id, criado_em);
create index publicacao_eventos_workspace_idx on public.publicacao_eventos (workspace_id, criado_em desc);
select private.aplicar_rls_padrao('public.publicacao_eventos', 'leitura');

create or replace function private.registrar_evento_publicacao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.publicacao_eventos (workspace_id, publicacao_id, status_anterior, status_novo, ator, detalhe)
    values (new.workspace_id, new.id,
            case when tg_op = 'UPDATE' then old.status end,
            new.status, auth.uid(),
            case when new.status = 'falhou' then left(new.ultimo_erro, 1000) end);
  end if;
  return new;
end;
$$;
revoke all on function private.registrar_evento_publicacao() from public, anon, authenticated;
create trigger publicacoes_eventos after insert or update of status on public.publicacoes
  for each row execute function private.registrar_evento_publicacao();
