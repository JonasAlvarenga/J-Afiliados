# J Afiliados

Plataforma de automação de marketing de afiliados para TikTok Shop Brasil.
Stack: React + JavaScript + Vite · Supabase (Postgres, Auth, Storage, Edge Functions) · GitHub.

## Banco de dados

Migrations versionadas em `supabase/migrations/` (ordem pelo prefixo de data):

| Arquivo | Conteúdo |
| --- | --- |
| 001 base_workspaces | schema `private`, workspaces, membros, funções de RLS |
| 002 catalogo_afiliados | lojas de origem, produtos, mídias, links de afiliado, comissões |
| 003 integracoes_credenciais | contas TikTok + tokens no Supabase Vault (só backend) |
| 004 conteudo | roteiros, vídeos, publicações, checklist de conformidade |
| 005 fila_metricas | fila de tarefas, métricas, pedidos de afiliado |
| 006 configuracoes_logs | configurações, uso de IA, logs, auditoria |
| 007 storage | buckets privados e políticas por workspace |
| 008 privilegios_explicitos | GRANTs mínimos por papel; remove TRUNCATE (que ignora RLS) |
| 009 indices_workspace | índices das FKs de `workspace_id` |
| 010 workspace_select_criador | criador enxerga o workspace no `insert().select()` |
| 011 plataformas_categorias_precos | plataformas (TikTok Shop, Shopee), programas de afiliados, categorias, histórico de preços |
| 012 automacoes | automações com pausar/retomar, execuções, eventos de publicação, anti-duplicidade |
| 013 pesquisa_cliques_financeiro | pesquisas e candidatos, cliques, custos, views financeiras e de desempenho |
| 014 historico_precos_relogio | histórico de preços aceita 2 mudanças na mesma transação |

Regra de dados: preço, comissão, vendas e avaliação só entram com a fonte que os
forneceu (`api_oficial`, `csv` ou `manual`); valor desconhecido fica `NULL`.
A única carga inicial é a lista de plataformas.

Os prefixos de data são as versões registradas no projeto Supabase `J Afiliados`
(`guvomusjvqyjrcnezumm`), para o Supabase CLI reconhecê-las como aplicadas.

Regras de segurança:
- RLS em todas as tabelas; `anon` sem acesso a nada; nenhum papel da API tem TRUNCATE.
- Projetos Supabase novos não concedem privilégios automáticos: toda tabela nova precisa de GRANT explícito (o helper `private.aplicar_rls_padrao` já faz isso).
- Tokens só no Vault; funções `backend_*` executáveis apenas pelo `service_role`.
- `service_role` e chaves de API vivem apenas nos secrets das Edge Functions. O frontend usa somente a URL do projeto e a publishable/anon key.

Testes locais: `supabase/tests/local_stubs.sql` + `rls_local.sql` + `rls_local_2.sql` (Postgres descartável; não aplicar no Supabase).
