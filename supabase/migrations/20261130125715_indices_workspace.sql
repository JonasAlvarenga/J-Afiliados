-- =====================================================================
-- J Afiliados — 009: índices para FKs de workspace_id que não tinham
-- índice líder (apontados pelo Performance Advisor). Aceleram a exclusão
-- em cascata de um workspace e os filtros por workspace.
-- =====================================================================
create index if not exists checklist_conformidade_workspace_idx on public.checklist_conformidade (workspace_id);
create index if not exists comissoes_workspace_idx on public.comissoes (workspace_id);
create index if not exists links_afiliado_workspace_idx on public.links_afiliado (workspace_id);
create index if not exists produto_midias_workspace_idx on public.produto_midias (workspace_id);
