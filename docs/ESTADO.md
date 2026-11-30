# Estado do projeto J Afiliados — 30/11/2026

Leia este arquivo antes de continuar o desenvolvimento.

## Infraestrutura

| Item | Valor |
| --- | --- |
| Repositório | `JonasAlvarenga/J-Afiliados` (branch `main`) — atualmente **público**; o dono vai torná-lo privado |
| Supabase | projeto `J Afiliados`, id `guvomusjvqyjrcnezumm`, plano Free, região us-east-1 |
| URL da API | `https://guvomusjvqyjrcnezumm.supabase.co` |
| NÃO MEXER | projeto Supabase `JA GESTAO` (`vyfzcszdbwqynjvwbrze`) e repositório `Ja-Gestao` |
| Custo | o usuário não quer pagar nada: só serviços gratuitos |

## Concluído

- **Banco**: 16 migrations em `supabase/migrations/` (nomes = versões aplicadas no Supabase). 30+ tabelas, todas com RLS; anon sem acesso; nenhum papel da API tem TRUNCATE; tokens/credenciais no Vault (schema `private`); funções `backend_*` só para `service_role`.
- **Pesquisa de produtos** (Prompt 3): Edge Functions `integracoes` (App ID/Secret da Shopee no Vault), `pesquisar-produtos` (Shopee Affiliate Open API, `productOfferV2`), `importar-candidatos` (CSV com mapeamento de colunas; alternativa para TikTok Shop). RPC `selecionar_candidato(uuid)`. Views `vw_comparacao_candidatos`, `vw_financeiro_mensal`, `vw_custo_ia_mensal`, `vw_desempenho_produto`, `vw_desempenho_diario`.
- **Vídeos** (Prompt 4, custo zero): Edge Functions `gerar-roteiro` (Gemini Flash-Lite + verificador anti-invenção), `gerar-narracao` (Gemini TTS + legendas por pausas + `plano.json`), `importar-midia` (imagem da API oficial). Montador no navegador: `web/src/lib/montador/` (`urlsDoPlano` → `montarVideo` → `salvarVideoMontado`). Ver `docs/videos.md`.
- **Automação (base no banco)**: tabelas `automacoes` (6 tipos, nascem desligadas), `execucoes_automacao`, pausa geral em `configuracoes.automacoes_pausadas`, `backend_reservar_automacoes`, `backend_pegar_tarefas`, `backend_finalizar_tarefa`, `backend_liberar_tarefas_travadas`. Falta o agendador (pg_cron/Edge Function).
- **Regra de publicação**: nada é agendado/publicado sem aprovação humana (constraint em `publicacoes`). Fluxos: `manual` (padrão, sempre permitido), `rascunho_api`, `shoppable_api` (dependem de aprovação do TikTok).

Todas as Edge Functions usam `verify_jwt = false` e validam o usuário no código (`_shared/servidor.ts → autenticar`).

## Pendente

1. **Prompt 7 — painel** (React + JavaScript + Vite), em `web/` (hoje só tem `package.json` mínimo e `src/lib/montador/`). Telas: login, workspace, pesquisa/candidatos (ranking, comparação, selecionar), produtos (imagens, links, comissões), roteiros (gerar, revisar, aprovar), vídeos (gerar narração, montar no navegador, revisar/assistir), fila de publicação (manual com instruções, checklist de conformidade, aprovação), resultados (cliques, vendas, comissões, financeiro, desempenho), automações (iniciar/pausar/retomar), configurações (plataformas, categorias, frequência), integrações (Shopee). Frontend usa SOMENTE a URL do projeto + publishable/anon key.
2. **Prompt 6 — agendador na nuvem** (pg_cron chamando uma Edge Function que usa `backend_reservar_automacoes`).
3. **Prompt 5 — TikTok**: fila manual com instruções já suportada pelo banco; APIs dependem de aprovação.

## Testes

```
node --experimental-strip-types --test supabase/functions/_shared/tests/*.test.ts
node --test web/src/lib/montador/quadros.test.js
```
Testes SQL em `supabase/tests/` (Postgres local descartável: `local_stubs.sql` + `rls_local*.sql`).

## Do lado do usuário

- `GEMINI_API_KEY` (grátis, Google AI Studio) nos secrets das Edge Functions.
- App ID + Secret da Shopee Afiliados (cadastrar pelo painel quando existir).
- Tornar o repositório privado.
