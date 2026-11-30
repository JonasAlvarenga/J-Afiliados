-- =====================================================================
-- J Afiliados — 002: catálogo (lojas de origem, produtos, mídias,
-- links de afiliado e comissões).
-- Chaves estrangeiras compostas (id, workspace_id) garantem que um
-- registro filho nunca aponte para dados de outro workspace.
-- Nenhum dado é inserido aqui: produtos vêm do usuário ou da API oficial.
-- =====================================================================

-- Lojas / vendedores de origem dos produtos afiliados
create table public.lojas_origem (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  nome              text not null check (char_length(nome) between 1 and 160),
  plataforma        text not null default 'tiktok_shop' check (plataforma in ('tiktok_shop', 'outra')),
  id_externo        text,            -- shop_id oficial, quando vier da API
  url               text check (url is null or url ~* '^https://'),
  observacoes       text,
  ativa             boolean not null default true,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, plataforma, id_externo)
);

create table public.produtos (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete cascade,
  loja_id            uuid,
  nome               text not null check (char_length(nome) between 1 and 300),
  descricao          text,
  categoria          text,
  preco_centavos     bigint check (preco_centavos is null or preco_centavos >= 0),
  moeda              char(3) not null default 'BRL',
  url_produto        text check (url_produto is null or url_produto ~* '^https://'),
  tiktok_product_id  text,
  origem             text not null default 'manual' check (origem in ('manual', 'api_tiktok_shop', 'csv')),
  status             text not null default 'ativo' check (status in ('ativo', 'pausado', 'arquivado')),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, tiktok_product_id),
  foreign key (loja_id, workspace_id) references public.lojas_origem (id, workspace_id) on delete restrict
);
create index produtos_loja_idx on public.produtos (loja_id, workspace_id);
create index produtos_workspace_status_idx on public.produtos (workspace_id, status);

-- Imagens/vídeos do produto com registro do direito de uso
create table public.produto_midias (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  produto_id       uuid not null,
  tipo             text not null check (tipo in ('imagem', 'video')),
  storage_path     text not null,   -- caminho no bucket privado
  fonte_direito    text not null check (fonte_direito in ('proprio', 'fornecido_pela_loja', 'api_oficial', 'licenciado')),
  descricao_direito text,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete cascade
);
create index produto_midias_produto_idx on public.produto_midias (produto_id, workspace_id);

create table public.links_afiliado (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  produto_id     uuid not null,
  url            text not null check (url ~* '^https://'),
  origem         text not null default 'manual' check (origem in ('manual', 'api_tiktok_shop')),
  campanha       text,
  ativo          boolean not null default true,
  valido_ate     timestamptz,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (id, workspace_id),
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete cascade
);
create index links_afiliado_produto_idx on public.links_afiliado (produto_id, workspace_id);

-- Histórico de taxas de comissão (o valor ganho fica em pedidos_afiliado)
create table public.comissoes (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  produto_id        uuid not null,
  link_id           uuid,
  taxa_percentual   numeric(5, 2) not null check (taxa_percentual >= 0 and taxa_percentual <= 100),
  valido_de         timestamptz not null default now(),
  valido_ate        timestamptz,
  fonte             text not null default 'manual' check (fonte in ('manual', 'api_tiktok_shop', 'csv')),
  observacoes       text,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  check (valido_ate is null or valido_ate > valido_de),
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete cascade,
  foreign key (link_id, workspace_id) references public.links_afiliado (id, workspace_id) on delete set null (link_id)
);
create index comissoes_produto_idx on public.comissoes (produto_id, workspace_id, valido_de desc);
create index comissoes_link_idx on public.comissoes (link_id, workspace_id);

-- Triggers de atualizado_em
create trigger lojas_origem_atualizado_em before update on public.lojas_origem
  for each row execute function private.definir_atualizado_em();
create trigger produtos_atualizado_em before update on public.produtos
  for each row execute function private.definir_atualizado_em();
create trigger produto_midias_atualizado_em before update on public.produto_midias
  for each row execute function private.definir_atualizado_em();
create trigger links_afiliado_atualizado_em before update on public.links_afiliado
  for each row execute function private.definir_atualizado_em();
create trigger comissoes_atualizado_em before update on public.comissoes
  for each row execute function private.definir_atualizado_em();

-- RLS: membros leem, dono/editor editam
select private.aplicar_rls_padrao('public.lojas_origem', 'edicao');
select private.aplicar_rls_padrao('public.produtos', 'edicao');
select private.aplicar_rls_padrao('public.produto_midias', 'edicao');
select private.aplicar_rls_padrao('public.links_afiliado', 'edicao');
select private.aplicar_rls_padrao('public.comissoes', 'edicao');
