-- =====================================================================
-- J Afiliados — 011: plataformas (TikTok Shop, Shopee), programas de
-- afiliados, categorias e histórico de preços.
-- Altera tabelas existentes (ainda vazias) em vez de recriá-las.
-- A única carga de dados é a lista de PLATAFORMAS (referência), nunca
-- produtos, preços ou comissões.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Plataformas: tabela global de referência, só leitura para usuários
-- ---------------------------------------------------------------------
create table public.plataformas (
  codigo     text primary key check (codigo ~ '^[a-z0-9_]{2,40}$'),
  nome       text not null,
  ativa      boolean not null default true,
  criado_em  timestamptz not null default now()
);
insert into public.plataformas (codigo, nome) values
  ('tiktok_shop', 'TikTok Shop'),
  ('shopee', 'Shopee'),
  ('outra', 'Outra');

alter table public.plataformas enable row level security;
revoke all on public.plataformas from anon, authenticated;
grant select on public.plataformas to authenticated;
grant select, insert, update, delete on public.plataformas to service_role;
create policy plataformas_select on public.plataformas for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- Programas de afiliados do usuário em cada plataforma
-- (id_afiliado é o identificador PÚBLICO; credenciais ficam no Vault)
-- ---------------------------------------------------------------------
create table public.programas_afiliado (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.workspaces (id) on delete cascade,
  plataforma    text not null references public.plataformas (codigo) on update cascade,
  nome          text not null check (char_length(nome) between 1 and 160),
  id_afiliado   text,
  url_painel    text check (url_painel is null or url_painel ~* '^https://'),
  status        text not null default 'ativo' check (status in ('pendente', 'ativo', 'inativo')),
  observacoes   text,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, plataforma, nome)
);
create index programas_afiliado_workspace_idx on public.programas_afiliado (workspace_id);
create index programas_afiliado_plataforma_idx on public.programas_afiliado (plataforma);
create trigger programas_afiliado_atualizado_em before update on public.programas_afiliado
  for each row execute function private.definir_atualizado_em();
select private.aplicar_rls_padrao('public.programas_afiliado', 'edicao');

-- ---------------------------------------------------------------------
-- Categorias (hierárquicas, por workspace)
-- ---------------------------------------------------------------------
create table public.categorias (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references public.workspaces (id) on delete cascade,
  nome              text not null check (char_length(nome) between 1 and 120),
  categoria_pai_id  uuid,
  ativa             boolean not null default true,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  unique (id, workspace_id),
  check (categoria_pai_id is null or categoria_pai_id <> id),
  foreign key (categoria_pai_id, workspace_id) references public.categorias (id, workspace_id) on delete set null (categoria_pai_id)
);
create unique index categorias_nome_unico_idx
  on public.categorias (workspace_id, coalesce(categoria_pai_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(nome));
create index categorias_pai_idx on public.categorias (categoria_pai_id, workspace_id);
create trigger categorias_atualizado_em before update on public.categorias
  for each row execute function private.definir_atualizado_em();
select private.aplicar_rls_padrao('public.categorias', 'edicao');

-- ---------------------------------------------------------------------
-- Lojas de origem: plataforma passa a ser FK da tabela de referência
-- ---------------------------------------------------------------------
alter table public.lojas_origem drop constraint lojas_origem_plataforma_check;
alter table public.lojas_origem alter column plataforma drop default;
alter table public.lojas_origem
  add constraint lojas_origem_plataforma_fkey foreign key (plataforma) references public.plataformas (codigo) on update cascade;
create index lojas_origem_plataforma_idx on public.lojas_origem (plataforma);

-- ---------------------------------------------------------------------
-- Produtos: plataforma, id externo genérico, categoria estruturada
-- ---------------------------------------------------------------------
alter table public.produtos drop constraint produtos_workspace_id_tiktok_product_id_key;
alter table public.produtos rename column tiktok_product_id to id_externo;
alter table public.produtos add column plataforma text not null references public.plataformas (codigo) on update cascade;
alter table public.produtos add column programa_id uuid;
alter table public.produtos add column categoria_id uuid;
alter table public.produtos rename column categoria to categoria_plataforma;
alter table public.produtos add column preco_original_centavos bigint
  check (preco_original_centavos is null or preco_original_centavos >= 0);
alter table public.produtos add column preco_atualizado_em timestamptz;
alter table public.produtos
  add constraint produtos_plataforma_id_externo_key unique (workspace_id, plataforma, id_externo),
  add constraint produtos_programa_fkey foreign key (programa_id, workspace_id)
    references public.programas_afiliado (id, workspace_id) on delete set null (programa_id),
  add constraint produtos_categoria_fkey foreign key (categoria_id, workspace_id)
    references public.categorias (id, workspace_id) on delete set null (categoria_id);
alter table public.produtos drop constraint produtos_origem_check;
alter table public.produtos add constraint produtos_origem_check
  check (origem in ('manual', 'api_oficial', 'csv', 'pesquisa'));
create index produtos_plataforma_idx on public.produtos (plataforma);
create index produtos_programa_idx on public.produtos (programa_id, workspace_id);
create index produtos_categoria_idx on public.produtos (categoria_id, workspace_id);

-- ---------------------------------------------------------------------
-- Links, comissões e pedidos: fontes genéricas + vínculo com programa
-- ---------------------------------------------------------------------
alter table public.links_afiliado add column programa_id uuid;
alter table public.links_afiliado
  add constraint links_afiliado_programa_fkey foreign key (programa_id, workspace_id)
    references public.programas_afiliado (id, workspace_id) on delete set null (programa_id);
alter table public.links_afiliado drop constraint links_afiliado_origem_check;
alter table public.links_afiliado add constraint links_afiliado_origem_check
  check (origem in ('manual', 'api_oficial'));
create index links_afiliado_programa_idx on public.links_afiliado (programa_id, workspace_id);

alter table public.comissoes drop constraint comissoes_fonte_check;
alter table public.comissoes add constraint comissoes_fonte_check
  check (fonte in ('manual', 'api_oficial', 'csv'));

alter table public.pedidos_afiliado drop constraint pedidos_afiliado_fonte_check;
alter table public.pedidos_afiliado drop constraint pedidos_afiliado_workspace_id_fonte_pedido_externo_id_key;
alter table public.pedidos_afiliado add column plataforma text not null references public.plataformas (codigo) on update cascade;
alter table public.pedidos_afiliado add constraint pedidos_afiliado_fonte_check
  check (fonte in ('manual', 'api_oficial', 'csv'));
alter table public.pedidos_afiliado
  add constraint pedidos_afiliado_pedido_unico unique (workspace_id, plataforma, pedido_externo_id);
create index pedidos_afiliado_plataforma_idx on public.pedidos_afiliado (plataforma);

alter table public.metricas_publicacao drop constraint metricas_publicacao_fonte_check;
alter table public.metricas_publicacao add constraint metricas_publicacao_fonte_check
  check (fonte in ('api_oficial', 'manual', 'csv'));

-- ---------------------------------------------------------------------
-- Histórico de preços (cada valor com sua fonte e data de coleta)
-- ---------------------------------------------------------------------
create table public.historico_precos (
  id                       bigint generated always as identity primary key,
  workspace_id             uuid not null references public.workspaces (id) on delete cascade,
  produto_id               uuid not null,
  preco_centavos           bigint not null check (preco_centavos >= 0),
  preco_original_centavos  bigint check (preco_original_centavos is null or preco_original_centavos >= 0),
  moeda                    char(3) not null default 'BRL',
  fonte                    text not null check (fonte in ('manual', 'api_oficial', 'csv', 'pesquisa')),
  coletado_em              timestamptz not null default now(),
  unique (produto_id, coletado_em, fonte),
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete cascade
);
create index historico_precos_produto_idx on public.historico_precos (produto_id, workspace_id, coletado_em desc);
create index historico_precos_workspace_idx on public.historico_precos (workspace_id);
select private.aplicar_rls_padrao('public.historico_precos', 'leitura');

-- Cada preço novo do produto vai para o histórico, com a fonte do produto.
-- BEFORE carimba preco_atualizado_em; AFTER grava o histórico (no INSERT a
-- linha do produto precisa existir por causa da FK).
create or replace function private.registrar_historico_preco_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.preco_centavos is not null then
    insert into public.historico_precos
      (workspace_id, produto_id, preco_centavos, preco_original_centavos, moeda, fonte)
    values
      (new.workspace_id, new.id, new.preco_centavos, new.preco_original_centavos, new.moeda,
       case new.origem when 'api_oficial' then 'api_oficial' when 'csv' then 'csv'
                       when 'pesquisa' then 'pesquisa' else 'manual' end);
  end if;
  return new;
end;
$$;
revoke all on function private.registrar_historico_preco_insert() from public, anon, authenticated;

create or replace function private.carimbar_preco()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.preco_centavos is not null and (tg_op = 'INSERT'
     or new.preco_centavos is distinct from old.preco_centavos
     or new.preco_original_centavos is distinct from old.preco_original_centavos) then
    new.preco_atualizado_em := now();
  end if;
  return new;
end;
$$;
revoke all on function private.carimbar_preco() from public, anon, authenticated;

create or replace function private.registrar_historico_preco_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.preco_centavos is not null
     and (new.preco_centavos is distinct from old.preco_centavos
          or new.preco_original_centavos is distinct from old.preco_original_centavos) then
    insert into public.historico_precos
      (workspace_id, produto_id, preco_centavos, preco_original_centavos, moeda, fonte)
    values
      (new.workspace_id, new.id, new.preco_centavos, new.preco_original_centavos, new.moeda,
       case new.origem when 'api_oficial' then 'api_oficial' when 'csv' then 'csv'
                       when 'pesquisa' then 'pesquisa' else 'manual' end);
  end if;
  return new;
end;
$$;
revoke all on function private.registrar_historico_preco_update() from public, anon, authenticated;

create trigger produtos_carimbar_preco before insert or update on public.produtos
  for each row execute function private.carimbar_preco();
create trigger produtos_historico_preco_ins after insert on public.produtos
  for each row execute function private.registrar_historico_preco_insert();
create trigger produtos_historico_preco_upd after update on public.produtos
  for each row execute function private.registrar_historico_preco_update();
