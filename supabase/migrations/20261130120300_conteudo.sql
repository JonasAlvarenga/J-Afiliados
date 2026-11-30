-- =====================================================================
-- J Afiliados — 004: roteiros, vídeos, publicações e checklist de
-- conformidade. Publicação "manual" (fluxo A), "rascunho_api" (B) e
-- "shoppable_api" (C) ficam separadas no campo fluxo.
-- =====================================================================

create table public.roteiros (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  produto_id      uuid not null,
  titulo          text,
  gancho          text not null,
  corpo           text not null,
  chamada_acao    text,
  variante        text not null default 'A',
  gerado_por_ia   boolean not null default true,
  modelo_ia       text,
  versao_prompt   text,
  status          text not null default 'rascunho' check (status in ('rascunho', 'aprovado', 'rejeitado', 'arquivado')),
  aprovado_por    uuid references auth.users (id) on delete set null,
  aprovado_em     timestamptz,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (id, workspace_id),
  check (status <> 'aprovado' or (aprovado_por is not null and aprovado_em is not null)),
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete cascade
);
create index roteiros_produto_idx on public.roteiros (produto_id, workspace_id);
create index roteiros_workspace_status_idx on public.roteiros (workspace_id, status);
create index roteiros_aprovado_por_idx on public.roteiros (aprovado_por);

create table public.videos (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete cascade,
  roteiro_id         uuid not null,
  template           text,
  voz                text,
  duracao_segundos   numeric(6, 2) check (duracao_segundos is null or duracao_segundos > 0),
  largura            integer not null default 1080 check (largura > 0),
  altura             integer not null default 1920 check (altura > 0),
  storage_path       text,
  capa_storage_path  text,
  render_provedor    text,
  render_job_id      text,
  status             text not null default 'pendente' check (status in ('pendente', 'renderizando', 'pronto', 'falhou', 'arquivado')),
  erro               text,
  conteudo_ia        boolean not null default true,   -- vira is_aigc / rótulo de IA
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  unique (id, workspace_id),
  check (status <> 'pronto' or storage_path is not null),
  foreign key (roteiro_id, workspace_id) references public.roteiros (id, workspace_id) on delete cascade
);
create index videos_roteiro_idx on public.videos (roteiro_id, workspace_id);
create index videos_workspace_status_idx on public.videos (workspace_id, status);
create unique index videos_render_job_idx on public.videos (render_provedor, render_job_id) where render_job_id is not null;

create table public.publicacoes (
  id                     uuid primary key default gen_random_uuid(),
  workspace_id           uuid not null references public.workspaces (id) on delete cascade,
  video_id               uuid not null,
  produto_id             uuid,
  link_id                uuid,
  conta_tiktok_id        uuid,
  fluxo                  text not null default 'manual' check (fluxo in ('manual', 'rascunho_api', 'shoppable_api', 'direct_post_api')),
  legenda                text check (legenda is null or char_length(legenda) <= 2200),
  hashtags               text[] not null default '{}',
  privacidade            text check (privacidade is null or privacidade in ('PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY')),
  divulgacao_comercial   text not null default 'promocional' check (divulgacao_comercial in ('nenhuma', 'promocional', 'parceria_paga')),
  rotulo_ia              boolean not null default true,
  agendado_para          timestamptz,
  status                 text not null default 'rascunho' check (status in ('rascunho', 'aguardando_aprovacao', 'aprovado', 'agendado', 'publicando', 'publicado', 'falhou', 'cancelado')),
  aprovado_por           uuid references auth.users (id) on delete set null,
  aprovado_em            timestamptz,
  tiktok_publish_id      text,
  tiktok_post_id         text,
  url_post               text check (url_post is null or url_post ~* '^https://'),
  publicado_em           timestamptz,
  ultimo_erro            text,
  criado_em              timestamptz not null default now(),
  atualizado_em          timestamptz not null default now(),
  unique (id, workspace_id),
  -- regra de negócio: nada é agendado ou publicado sem aprovação humana
  check (status not in ('aprovado', 'agendado', 'publicando', 'publicado') or (aprovado_por is not null and aprovado_em is not null)),
  check (status <> 'agendado' or agendado_para is not null),
  -- produto na cesta amarela só pelo fluxo manual ou shoppable_api
  check (produto_id is null or fluxo in ('manual', 'rascunho_api', 'shoppable_api')),
  foreign key (video_id, workspace_id) references public.videos (id, workspace_id) on delete restrict,
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete restrict,
  foreign key (link_id, workspace_id) references public.links_afiliado (id, workspace_id) on delete set null (link_id),
  foreign key (conta_tiktok_id, workspace_id) references public.contas_tiktok (id, workspace_id) on delete set null (conta_tiktok_id)
);
create index publicacoes_video_idx on public.publicacoes (video_id, workspace_id);
create index publicacoes_produto_idx on public.publicacoes (produto_id, workspace_id);
create index publicacoes_link_idx on public.publicacoes (link_id, workspace_id);
create index publicacoes_conta_idx on public.publicacoes (conta_tiktok_id, workspace_id);
create index publicacoes_aprovado_por_idx on public.publicacoes (aprovado_por);
create index publicacoes_agenda_idx on public.publicacoes (agendado_para) where status = 'agendado';
create index publicacoes_workspace_status_idx on public.publicacoes (workspace_id, status, criado_em desc);
create unique index publicacoes_tiktok_post_idx on public.publicacoes (tiktok_post_id) where tiktok_post_id is not null;

-- Checklist obrigatório antes de publicar (rótulo de IA, divulgação etc.)
create table public.checklist_conformidade (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  publicacao_id   uuid not null,
  item            text not null check (item in (
                    'rotulo_ia', 'divulgacao_comercial', 'alegacoes_verificaveis',
                    'direito_de_imagem', 'musica_licenciada', 'sem_depoimento_falso', 'produto_correto')),
  ok              boolean not null default false,
  verificado_por  uuid references auth.users (id) on delete set null,
  verificado_em   timestamptz,
  observacao      text,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (publicacao_id, item),
  check (not ok or (verificado_por is not null and verificado_em is not null)),
  foreign key (publicacao_id, workspace_id) references public.publicacoes (id, workspace_id) on delete cascade
);
create index checklist_workspace_idx on public.checklist_conformidade (publicacao_id, workspace_id);
create index checklist_verificado_por_idx on public.checklist_conformidade (verificado_por);

create trigger roteiros_atualizado_em before update on public.roteiros
  for each row execute function private.definir_atualizado_em();
create trigger videos_atualizado_em before update on public.videos
  for each row execute function private.definir_atualizado_em();
create trigger publicacoes_atualizado_em before update on public.publicacoes
  for each row execute function private.definir_atualizado_em();
create trigger checklist_atualizado_em before update on public.checklist_conformidade
  for each row execute function private.definir_atualizado_em();

select private.aplicar_rls_padrao('public.roteiros', 'edicao');
select private.aplicar_rls_padrao('public.videos', 'edicao');
select private.aplicar_rls_padrao('public.publicacoes', 'edicao');
select private.aplicar_rls_padrao('public.checklist_conformidade', 'edicao');
