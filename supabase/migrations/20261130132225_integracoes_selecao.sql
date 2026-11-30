-- =====================================================================
-- J Afiliados — 015: integrações de pesquisa (Shopee / TikTok Shop),
-- credenciais no Vault, seleção de candidato e comparação histórica.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Integrações (estado visível no painel; segredos só no Vault)
-- ---------------------------------------------------------------------
create table public.integracoes (
  id                     uuid primary key default gen_random_uuid(),
  workspace_id           uuid not null references public.workspaces (id) on delete cascade,
  tipo                   text not null check (tipo in ('shopee_affiliate_api', 'tiktok_shop_partner_api')),
  plataforma             text not null references public.plataformas (codigo) on update cascade,
  status                 text not null default 'configurada' check (status in ('configurada', 'valida', 'invalida')),
  identificador_mascara  text,          -- ex.: "12…89" do App ID, nunca o valor inteiro
  ultimo_teste_em        timestamptz,
  ultimo_erro            text,
  configurado_por        uuid references auth.users (id) on delete set null,
  criado_em              timestamptz not null default now(),
  atualizado_em          timestamptz not null default now(),
  unique (workspace_id, tipo),
  check ((tipo = 'shopee_affiliate_api' and plataforma = 'shopee')
      or (tipo = 'tiktok_shop_partner_api' and plataforma = 'tiktok_shop'))
);
create index integracoes_plataforma_idx on public.integracoes (plataforma);
create index integracoes_configurado_por_idx on public.integracoes (configurado_por);
create trigger integracoes_atualizado_em before update on public.integracoes
  for each row execute function private.definir_atualizado_em();
select private.aplicar_rls_padrao('public.integracoes', 'leitura');
grant delete on public.integracoes to authenticated;
create policy integracoes_delete on public.integracoes
  for delete to authenticated using (private.eh_dono(workspace_id));

create table private.credenciais_integracao (
  integracao_id     uuid primary key references public.integracoes (id) on delete cascade,
  vault_segredo_id  uuid not null,
  atualizado_em     timestamptz not null default now()
);
alter table private.credenciais_integracao enable row level security;
revoke all on private.credenciais_integracao from public, anon, authenticated;
grant select, insert, update, delete on private.credenciais_integracao to service_role;

create or replace function private.apagar_segredo_integracao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.vault_segredo_id;
  return old;
end;
$$;
revoke all on function private.apagar_segredo_integracao() from public, anon, authenticated;
create trigger credenciais_integracao_apagar after delete on private.credenciais_integracao
  for each row execute function private.apagar_segredo_integracao();

-- Grava (ou substitui) o segredo da integração. Só backend.
create or replace function private.salvar_credencial_integracao(
  p_workspace uuid, p_tipo text, p_segredo jsonb, p_mascara text, p_usuario uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plataforma text := case p_tipo when 'shopee_affiliate_api' then 'shopee'
                                   when 'tiktok_shop_partner_api' then 'tiktok_shop' end;
  v_integracao uuid;
  v_vault uuid;
begin
  if v_plataforma is null then
    raise exception 'tipo de integração inválido: %', p_tipo;
  end if;
  if jsonb_typeof(p_segredo) <> 'object' then
    raise exception 'segredo precisa ser um objeto JSON';
  end if;

  insert into public.integracoes (workspace_id, tipo, plataforma, status, identificador_mascara,
                                  ultimo_teste_em, ultimo_erro, configurado_por)
  values (p_workspace, p_tipo, v_plataforma, 'configurada', p_mascara, null, null, p_usuario)
  on conflict (workspace_id, tipo) do update
     set status = 'configurada', identificador_mascara = excluded.identificador_mascara,
         ultimo_teste_em = null, ultimo_erro = null, configurado_por = excluded.configurado_por
  returning id into v_integracao;

  select vault_segredo_id into v_vault from private.credenciais_integracao where integracao_id = v_integracao;
  if found then
    perform vault.update_secret(v_vault, p_segredo::text);
    update private.credenciais_integracao set atualizado_em = now() where integracao_id = v_integracao;
  else
    v_vault := vault.create_secret(p_segredo::text, 'integracao_' || v_integracao::text);
    insert into private.credenciais_integracao (integracao_id, vault_segredo_id) values (v_integracao, v_vault);
  end if;
  return v_integracao;
end;
$$;

create or replace function private.obter_credencial_integracao(p_workspace uuid, p_tipo text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select ds.decrypted_secret::jsonb
    from public.integracoes i
    join private.credenciais_integracao c on c.integracao_id = i.id
    join vault.decrypted_secrets ds on ds.id = c.vault_segredo_id
   where i.workspace_id = p_workspace and i.tipo = p_tipo;
$$;

revoke all on function private.salvar_credencial_integracao(uuid, text, jsonb, text, uuid) from public, anon, authenticated;
revoke all on function private.obter_credencial_integracao(uuid, text) from public, anon, authenticated;
grant execute on function private.salvar_credencial_integracao(uuid, text, jsonb, text, uuid) to service_role;
grant execute on function private.obter_credencial_integracao(uuid, text) to service_role;

create or replace function public.backend_salvar_credencial_integracao(
  p_workspace uuid, p_tipo text, p_segredo jsonb, p_mascara text, p_usuario uuid)
returns uuid
language sql
security invoker
set search_path = ''
as $$ select private.salvar_credencial_integracao(p_workspace, p_tipo, p_segredo, p_mascara, p_usuario); $$;

create or replace function public.backend_obter_credencial_integracao(p_workspace uuid, p_tipo text)
returns jsonb
language sql
security invoker
set search_path = ''
as $$ select private.obter_credencial_integracao(p_workspace, p_tipo); $$;

revoke all on function public.backend_salvar_credencial_integracao(uuid, text, jsonb, text, uuid) from public, anon, authenticated;
revoke all on function public.backend_obter_credencial_integracao(uuid, text) from public, anon, authenticated;
grant execute on function public.backend_salvar_credencial_integracao(uuid, text, jsonb, text, uuid) to service_role;
grant execute on function public.backend_obter_credencial_integracao(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- Candidatos: link de afiliado devolvido pela fonte oficial
-- ---------------------------------------------------------------------
alter table public.candidatos_produto
  add column link_afiliado text check (link_afiliado is null or link_afiliado ~* '^https://');

-- ---------------------------------------------------------------------
-- Selecionar candidato: vira produto + link + comissão (dados da fonte)
-- security invoker: o RLS de quem chama decide (só dono/editor consegue).
-- ---------------------------------------------------------------------
create or replace function public.selecionar_candidato(p_candidato_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c public.candidatos_produto%rowtype;
  v_fonte text;
  v_origem text;
  v_produto uuid;
begin
  select * into c from public.candidatos_produto where id = p_candidato_id;
  if not found then
    raise exception 'candidato não encontrado' using errcode = 'P0002';
  end if;
  if c.status = 'selecionado' and c.produto_id is not null then
    return c.produto_id;
  end if;

  select fonte_dados into v_fonte from public.pesquisas_produtos where id = c.pesquisa_id;
  v_origem := case v_fonte when 'api_oficial' then 'api_oficial' when 'csv' then 'csv' else 'manual' end;

  select id into v_produto from public.produtos
   where workspace_id = c.workspace_id and plataforma = c.plataforma and id_externo = c.id_externo;

  if v_produto is null then
    insert into public.produtos (workspace_id, nome, plataforma, id_externo, url_produto,
                                 categoria_plataforma, preco_centavos, preco_original_centavos, moeda, origem)
    values (c.workspace_id, c.nome, c.plataforma, c.id_externo, c.url,
            c.categoria_plataforma, c.preco_centavos, c.preco_original_centavos, c.moeda, v_origem)
    returning id into v_produto;
  elsif c.preco_centavos is not null then
    update public.produtos
       set preco_centavos = c.preco_centavos,
           preco_original_centavos = c.preco_original_centavos,
           origem = v_origem,
           status = case when status = 'arquivado' then 'ativo' else status end
     where id = v_produto;
  end if;

  if c.link_afiliado is not null and not exists (
       select 1 from public.links_afiliado where produto_id = v_produto and url = c.link_afiliado) then
    insert into public.links_afiliado (workspace_id, produto_id, url, origem)
    values (c.workspace_id, v_produto, c.link_afiliado,
            case when v_fonte = 'api_oficial' then 'api_oficial' else 'manual' end);
  end if;

  if c.taxa_comissao_percentual is not null and not exists (
       select 1 from public.comissoes
        where produto_id = v_produto and valido_ate is null
          and taxa_percentual = c.taxa_comissao_percentual) then
    update public.comissoes set valido_ate = now()
     where produto_id = v_produto and valido_ate is null;
    insert into public.comissoes (workspace_id, produto_id, taxa_percentual, fonte, observacoes)
    values (c.workspace_id, v_produto, c.taxa_comissao_percentual, v_origem,
            'Taxa informada pela pesquisa de ' || to_char(c.coletado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'));
  end if;

  update public.candidatos_produto set status = 'selecionado', produto_id = v_produto where id = c.id;
  return v_produto;
end;
$$;
revoke all on function public.selecionar_candidato(uuid) from public, anon;
grant execute on function public.selecionar_candidato(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Comparação: cada produto externo ao longo de todas as pesquisas
-- ---------------------------------------------------------------------
create view public.vw_comparacao_candidatos with (security_invoker = true) as
with base as (
  select c.*,
         row_number() over (partition by c.workspace_id, c.plataforma, c.id_externo order by c.coletado_em desc) as rn_ultimo,
         row_number() over (partition by c.workspace_id, c.plataforma, c.id_externo order by c.coletado_em asc)  as rn_primeiro
    from public.candidatos_produto c
), agregado as (
  select workspace_id, plataforma, id_externo,
         count(*)                         as vezes_encontrado,
         min(coletado_em)                 as primeira_coleta,
         max(coletado_em)                 as ultima_coleta,
         min(preco_centavos)              as menor_preco_centavos,
         max(preco_centavos)              as maior_preco_centavos,
         max(taxa_comissao_percentual)    as maior_taxa_percentual,
         bool_or(status = 'selecionado')  as ja_selecionado
    from base
   group by 1, 2, 3
)
select u.workspace_id, u.plataforma, u.id_externo,
       u.id                          as candidato_id_mais_recente,
       u.nome, u.url, u.url_imagem, u.loja_nome, u.categoria_plataforma,
       u.preco_centavos              as preco_atual_centavos,
       p.preco_centavos              as preco_primeira_coleta_centavos,
       case when p.preco_centavos > 0 and u.preco_centavos is not null
            then round((u.preco_centavos - p.preco_centavos) * 100.0 / p.preco_centavos, 2) end as variacao_preco_percentual,
       u.taxa_comissao_percentual    as taxa_atual_percentual,
       u.comissao_estimada_centavos  as comissao_estimada_atual_centavos,
       u.vendas_informadas, u.avaliacao, u.pontuacao, u.criterios_pontuacao, u.status,
       a.vezes_encontrado, a.primeira_coleta, a.ultima_coleta,
       a.menor_preco_centavos, a.maior_preco_centavos, a.maior_taxa_percentual, a.ja_selecionado
  from base u
  join base p on p.workspace_id = u.workspace_id and p.plataforma = u.plataforma
             and p.id_externo = u.id_externo and p.rn_primeiro = 1
  join agregado a on a.workspace_id = u.workspace_id and a.plataforma = u.plataforma and a.id_externo = u.id_externo
 where u.rn_ultimo = 1;

revoke all on public.vw_comparacao_candidatos from anon, authenticated;
grant select on public.vw_comparacao_candidatos to authenticated, service_role;
