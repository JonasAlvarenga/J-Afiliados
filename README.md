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

Regras de segurança:
- RLS em todas as tabelas; `anon` sem acesso a nada.
- Tokens só no Vault; funções `backend_*` executáveis apenas pelo `service_role`.
- `service_role` e chaves de API vivem apenas nos secrets das Edge Functions. O frontend usa somente a URL do projeto e a publishable/anon key.

Testes locais: `supabase/tests/local_stubs.sql` + `supabase/tests/rls_local.sql` (Postgres descartável; não aplicar no Supabase).
