-- =====================================================================
-- J Afiliados — 013: pesquisas de produtos (histórico + candidatos),
-- cliques, custos operacionais e relatórios financeiros.
-- Regra: preço, comissão, vendas e avaliação só entram com a fonte que
-- os forneceu; campo desconhecido fica NULL (nunca estimado/inventado).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Pesquisas (cada execução fica no histórico)
-- ---------------------------------------------------------------------
create table public.pesquisas_produtos (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references public.workspaces (id) on delete cascade,
  plataforma         text not null references public.plataformas (codigo) on update cascade,
  fonte_dados        text not null check (fonte_dados in ('api_oficial', 'csv', 'manual')),
  parametros         jsonb not null default '{}'::jsonb check (jsonb_typeof(parametros) = 'object'),
  status             text not null default 'executando' check (status in ('executando', 'concluida', 'falhou')),
  total_resultados   integer not null default 0 check (total_resultados >= 0),
  erro               text,
  execucao_id        bigint references public.execucoes_automacao (id) on delete set null,
  criado_por         uuid default auth.uid() references auth.users (id) on delete set null,
  iniciada_em        timestamptz not null default now(),
  concluida_em       timestamptz,
  unique (id, workspace_id)
);
create index pesquisas_produtos_workspace_idx on public.pesquisas_produtos (workspace_id, iniciada_em desc);
create index pesquisas_produtos_plataforma_idx on public.pesquisas_produtos (plataforma);
create index pesquisas_produtos_execucao_idx on public.pesquisas_produtos (execucao_id);
create index pesquisas_produtos_criado_por_idx on public.pesquisas_produtos (criado_por);
-- Pelo painel o usuário registra pesquisas manuais/CSV; o backend as da API.
select private.aplicar_rls_padrao('public.pesquisas_produtos', 'edicao');

-- ---------------------------------------------------------------------
-- Candidatos encontrados ("produtos encontrados")
-- ---------------------------------------------------------------------
create table public.candidatos_produto (
  id                          uuid primary key default gen_random_uuid(),
  workspace_id                uuid not null references public.workspaces (id) on delete cascade,
  pesquisa_id                 uuid not null,
  plataforma                  text not null references public.plataformas (codigo) on update cascade,
  id_externo                  text not null,
  nome                        text not null check (char_length(nome) between 1 and 300),
  url                         text check (url is null or url ~* '^https://'),
  url_imagem                  text check (url_imagem is null or url_imagem ~* '^https://'),
  loja_nome                   text,
  categoria_plataforma        text,
  preco_centavos              bigint check (preco_centavos is null or preco_centavos >= 0),
  preco_original_centavos     bigint check (preco_original_centavos is null or preco_original_centavos >= 0),
  moeda                       char(3) not null default 'BRL',
  taxa_comissao_percentual    numeric(5, 2) check (taxa_comissao_percentual is null or taxa_comissao_percentual between 0 and 100),
  comissao_estimada_centavos  bigint generated always as (
                                case when preco_centavos is not null and taxa_comissao_percentual is not null
                                     then round(preco_centavos * taxa_comissao_percentual / 100)::bigint end) stored,
  vendas_informadas           bigint check (vendas_informadas is null or vendas_informadas >= 0),
  avaliacao                   numeric(3, 2) check (avaliacao is null or avaliacao between 0 and 5),
  quantidade_avaliacoes       bigint check (quantidade_avaliacoes is null or quantidade_avaliacoes >= 0),
  dados_origem                jsonb not null default '{}'::jsonb,   -- resposta original da fonte, para auditoria
  pontuacao                   numeric(6, 2),
  criterios_pontuacao         jsonb not null default '{}'::jsonb,
  status                      text not null default 'novo' check (status in ('novo', 'selecionado', 'descartado')),
  produto_id                  uuid,
  coletado_em                 timestamptz not null default now(),
  atualizado_em               timestamptz not null default now(),
  unique (pesquisa_id, plataforma, id_externo),
  check (status <> 'selecionado' or produto_id is not null),
  foreign key (pesquisa_id, workspace_id) references public.pesquisas_produtos (id, workspace_id) on delete cascade,
  foreign key (produto_id, workspace_id) references public.produtos (id, workspace_id) on delete set null (produto_id)
);
create index candidatos_pesquisa_idx on public.candidatos_produto (pesquisa_id, workspace_id);
create index candidatos_ranking_idx on public.candidatos_produto (workspace_id, status, pontuacao desc nulls last);
create index candidatos_externo_idx on public.candidatos_produto (workspace_id, plataforma, id_externo, coletado_em desc);
create index candidatos_produto_idx on public.candidatos_produto (produto_id, workspace_id);
create index candidatos_plataforma_idx on public.candidatos_produto (plataforma);
create trigger candidatos_atualizado_em before update on public.candidatos_produto
  for each row execute function private.definir_atualizado_em();
select private.aplicar_rls_padrao('public.candidatos_produto', 'edicao');

-- ---------------------------------------------------------------------
-- Cliques por link e dia (plataformas informam agregado)
-- ---------------------------------------------------------------------
create table public.cliques_afiliado (
  id             bigint generated always as identity primary key,
  workspace_id   uuid not null references public.workspaces (id) on delete cascade,
  link_id        uuid not null,
  publicacao_id  uuid,
  data           date not null,
  cliques        integer not null check (cliques >= 0),
  fonte          text not null check (fonte in ('api_oficial', 'csv', 'manual')),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (link_id, data, fonte),
  foreign key (link_id, workspace_id) references public.links_afiliado (id, workspace_id) on delete cascade,
  foreign key (publicacao_id, workspace_id) references public.publicacoes (id, workspace_id) on delete set null (publicacao_id)
);
create index cliques_link_idx on public.cliques_afiliado (link_id, workspace_id);
create index cliques_publicacao_idx on public.cliques_afiliado (publicacao_id, workspace_id);
create index cliques_workspace_data_idx on public.cliques_afiliado (workspace_id, data desc);
create trigger cliques_atualizado_em before update on public.cliques_afiliado
  for each row execute function private.definir_atualizado_em();
select private.aplicar_rls_padrao('public.cliques_afiliado', 'edicao');

-- ---------------------------------------------------------------------
-- Custos operacionais (para o resultado financeiro)
-- ---------------------------------------------------------------------
create table public.custos_operacionais (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  descricao       text not null check (char_length(descricao) between 1 and 200),
  categoria       text not null check (categoria in ('ferramenta', 'ia', 'render', 'hospedagem', 'anuncio', 'amostra', 'outro')),
  valor_centavos  bigint not null check (valor_centavos >= 0),
  moeda           char(3) not null default 'BRL',
  data            date not null,
  observacoes     text,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);
create index custos_workspace_data_idx on public.custos_operacionais (workspace_id, data desc);
create trigger custos_atualizado_em before update on public.custos_operacionais
  for each row execute function private.definir_atualizado_em();
select private.aplicar_rls_padrao('public.custos_operacionais', 'edicao');

-- ---------------------------------------------------------------------
-- Relatórios (views com security_invoker: respeitam o RLS de quem consulta)
-- ---------------------------------------------------------------------
create view public.vw_financeiro_mensal with (security_invoker = true) as
with pedidos as (
  select workspace_id,
         date_trunc('month', data_pedido at time zone 'America/Sao_Paulo')::date as mes,
         moeda,
         count(*) filter (where status not in ('cancelado', 'devolvido'))                      as pedidos_validos,
         coalesce(sum(valor_venda_centavos) filter (where status not in ('cancelado', 'devolvido')), 0) as vendas_centavos,
         coalesce(sum(comissao_centavos) filter (where status = 'pendente'), 0)               as comissao_pendente_centavos,
         coalesce(sum(comissao_centavos) filter (where status = 'confirmado'), 0)             as comissao_confirmada_centavos,
         coalesce(sum(comissao_centavos) filter (where status = 'pago'), 0)                   as comissao_recebida_centavos
    from public.pedidos_afiliado
   group by 1, 2, 3
), custos as (
  select workspace_id, date_trunc('month', data)::date as mes, moeda,
         sum(valor_centavos) as custos_centavos
    from public.custos_operacionais
   group by 1, 2, 3
), meses as (
  select workspace_id, mes, moeda from pedidos
  union
  select workspace_id, mes, moeda from custos
)
select m.workspace_id, m.mes, m.moeda,
       coalesce(p.pedidos_validos, 0)               as pedidos_validos,
       coalesce(p.vendas_centavos, 0)               as vendas_centavos,
       coalesce(p.comissao_pendente_centavos, 0)    as comissao_pendente_centavos,
       coalesce(p.comissao_confirmada_centavos, 0)  as comissao_confirmada_centavos,
       coalesce(p.comissao_recebida_centavos, 0)    as comissao_recebida_centavos,
       coalesce(c.custos_centavos, 0)               as custos_centavos,
       coalesce(p.comissao_recebida_centavos, 0) - coalesce(c.custos_centavos, 0) as resultado_centavos
  from meses m
  left join pedidos p using (workspace_id, mes, moeda)
  left join custos  c using (workspace_id, mes, moeda);
comment on view public.vw_financeiro_mensal is
  'Resultado = comissão recebida (paga) − custos lançados, por moeda. Custos de IA em USD ficam em vw_custo_ia_mensal.';

create view public.vw_custo_ia_mensal with (security_invoker = true) as
select workspace_id,
       date_trunc('month', criado_em at time zone 'America/Sao_Paulo')::date as mes,
       servico,
       sum(custo_usd) as custo_usd
  from public.uso_ia
 group by 1, 2, 3;

create view public.vw_desempenho_produto with (security_invoker = true) as
select p.workspace_id, p.id as produto_id, p.nome, p.plataforma, p.status,
       (select count(*) from public.publicacoes pu where pu.produto_id = p.id and pu.status = 'publicado') as publicacoes,
       (select coalesce(sum(ca.cliques), 0) from public.cliques_afiliado ca
          join public.links_afiliado l on l.id = ca.link_id where l.produto_id = p.id) as cliques,
       (select count(*) from public.pedidos_afiliado pa
         where pa.produto_id = p.id and pa.status not in ('cancelado', 'devolvido')) as vendas,
       (select coalesce(sum(pa.comissao_centavos), 0) from public.pedidos_afiliado pa
         where pa.produto_id = p.id and pa.status in ('confirmado', 'pago')) as comissao_confirmada_centavos,
       (select coalesce(sum(pa.comissao_centavos), 0) from public.pedidos_afiliado pa
         where pa.produto_id = p.id and pa.status = 'pago') as comissao_recebida_centavos
  from public.produtos p;

create view public.vw_desempenho_diario with (security_invoker = true) as
with dias as (
  select workspace_id, data as dia from public.cliques_afiliado
  union
  select workspace_id, (data_pedido at time zone 'America/Sao_Paulo')::date from public.pedidos_afiliado
  union
  select workspace_id, (publicado_em at time zone 'America/Sao_Paulo')::date from public.publicacoes where publicado_em is not null
)
select d.workspace_id, d.dia,
       (select count(*) from public.publicacoes pu
         where pu.workspace_id = d.workspace_id and (pu.publicado_em at time zone 'America/Sao_Paulo')::date = d.dia) as publicacoes,
       (select coalesce(sum(c.cliques), 0) from public.cliques_afiliado c
         where c.workspace_id = d.workspace_id and c.data = d.dia) as cliques,
       (select count(*) from public.pedidos_afiliado pa
         where pa.workspace_id = d.workspace_id and (pa.data_pedido at time zone 'America/Sao_Paulo')::date = d.dia
           and pa.status not in ('cancelado', 'devolvido')) as vendas,
       (select coalesce(sum(pa.comissao_centavos), 0) from public.pedidos_afiliado pa
         where pa.workspace_id = d.workspace_id and (pa.data_pedido at time zone 'America/Sao_Paulo')::date = d.dia
           and pa.status in ('confirmado', 'pago')) as comissao_confirmada_centavos
  from dias d;

revoke all on public.vw_financeiro_mensal, public.vw_custo_ia_mensal,
              public.vw_desempenho_produto, public.vw_desempenho_diario from anon, authenticated;
grant select on public.vw_financeiro_mensal, public.vw_custo_ia_mensal,
                public.vw_desempenho_produto, public.vw_desempenho_diario to authenticated, service_role;
