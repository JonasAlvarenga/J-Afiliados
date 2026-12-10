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

## Painel — etapa 1 (10/12/2026)

`web/` (React 18 + Vite 5 + supabase-js, sem roteador: navegação por `#/tela/id`). Publicado pelo GitHub Pages (`.github/workflows/painel.yml`). Usa só a URL do projeto + chave publishable (padrão em `src/supabase.js`, sobrescrevível por `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`).

Telas prontas: login/criar conta/recuperar senha, criar workspace, Início (contadores + passo a passo), Pesquisar (Shopee pela API, ranking, escolher/descartar), Produtos (cadastro manual, imagens oficiais ou próprias com origem do direito, link de afiliado, gerar roteiro), Roteiros (editar, aprovar/rejeitar — editar volta para rascunho, gerar narração), Vídeos (montar no navegador, prévia, salvar, baixar, enviar para publicação), Publicar (legenda pronta para copiar, checklist de conformidade obrigatório, aprovação, instruções de postagem manual, marcar como publicado), Ajustes (Shopee salvar/testar, instruções da chave Gemini, nome da conta, senha).

## Pendente

1. **Painel — etapa 2**: importação de planilha (TikTok Shop), resultados (cliques, vendas, comissões, financeiro, desempenho), automações (iniciar/pausar/retomar), configurações (categorias, frequência, pontuação), membros do workspace.
2. **Prompt 6 — agendador na nuvem** (pg_cron chamando uma Edge Function que usa `backend_reservar_automacoes`).
3. **Prompt 5 — TikTok**: fila manual com instruções já suportada pelo banco; APIs dependem de aprovação.

## Testes

```
node --experimental-strip-types --test supabase/functions/_shared/tests/*.test.ts
node --test web/src/lib/montador/quadros.test.js
cd web && npm install && npm run dev   # painel local
```
Testes SQL em `supabase/tests/` (Postgres local descartável: `local_stubs.sql` + `rls_local*.sql`).

## Do lado do usuário

- `GEMINI_API_KEY` (grátis, Google AI Studio) nos secrets das Edge Functions.
- App ID + Secret da Shopee Afiliados (cadastrar pelo painel quando existir).
- Tornar o repositório privado.
