# Produção de vídeos com IA (custo zero)

Fluxo: **produto → roteiro (IA) → revisão → narração (IA) + legendas + plano → montagem no navegador → revisão → publicação**.

| Etapa | Onde roda | Serviço | Custo |
| --- | --- | --- | --- |
| Roteiro, título, descrição, hashtags | Edge Function `gerar-roteiro` | Gemini `gemini-3.1-flash-lite` (plano gratuito) | US$ 0 |
| Narração pt-BR | Edge Function `gerar-narracao` | Gemini TTS `gemini-3.1-flash-tts-preview` (plano gratuito) | US$ 0 |
| Legendas sincronizadas | Edge Function `gerar-narracao` | Detecção de pausas no próprio áudio (código próprio) | US$ 0 |
| Montagem 9:16 (1080×1920) | Navegador de quem revisa | Canvas + Web Audio + MediaRecorder | US$ 0 |
| Imagens oficiais do produto | Edge Function `importar-midia` | Imagem entregue pela API oficial de afiliados | US$ 0 |

## Configuração (uma vez)

1. Crie uma chave grátis em **Google AI Studio** (aistudio.google.com → Get API key). Não precisa de cartão.
2. No Supabase: **Project Settings → Edge Functions → Secrets** → adicione `GEMINI_API_KEY`.
3. Opcional (trocar modelo sem mexer no código): `GEMINI_MODELO_TEXTO`, `GEMINI_MODELO_VOZ`.

A chave nunca vai para o painel nem para o GitHub.

## Limites do plano gratuito

- O Google pode usar os dados enviados no plano gratuito para melhorar os produtos dele. Enviamos só dados públicos do produto (nome, preço, categoria, descrição).
- Cota diária limitada (relatos de ~10 narrações/dia; os números exatos aparecem no AI Studio). Ao estourar, a função responde 503 com a mensagem "Limite gratuito do Gemini atingido".
- Storage gratuito do Supabase: 1 GB. Narração WAV ≈ 1,4 MB, vídeo de 25 s ≈ 5–15 MB.
- A montagem exige o painel aberto (grava em tempo real). Todo vídeo já passa por revisão humana antes de publicar, então a montagem acontece na revisão.

## Regras de conteúdo (aplicadas no código)

- O roteiro só pode usar os fatos do produto (nome, preço, categoria, descrição oficial, loja; nota e vendas apenas se a plataforma informou).
- `_shared/roteiro.ts → verificarRoteiro` recusa: números que não estão nos dados, experiência pessoal ("eu usei", "testei"), depoimentos, promessas absolutas ou de saúde, superlativos ("o melhor do mundo"), urgência falsa ("últimas unidades"), menção a avaliações/vendas sem dado. A IA tem 2 tentativas; se falhar, nada é salvo.
- Duração da fala: 15 a 30 s (estimada no roteiro e medida na narração).
- A descrição sempre termina com o aviso de link de afiliado.
- O vídeo usa somente imagens em `produto_midias` (com origem do direito de uso). Não usa sua imagem nem sua voz.
- `videos.conteudo_ia = true` → o rótulo de conteúdo de IA do TikTok deve ser ativado na publicação.
- Narração só é gerada com o roteiro **aprovado** e pelo menos uma imagem autorizada.

## Funções

| Função | Entrada | Saída |
| --- | --- | --- |
| `gerar-roteiro` | `workspace_id`, `produto_id`, `duracao_alvo?` | roteiro em `rascunho` (ou 422 com os problemas) |
| `gerar-narracao` | `workspace_id`, `roteiro_id`, `voz?`, `estilo?` | vídeo em `aguardando_montagem` + `narracao.wav`, `legendas.vtt`, `plano.json` |
| `importar-midia` | `workspace_id`, `produto_id` | imagem oficial copiada para `midias-produtos` |

Montagem no painel: `web/src/lib/montador/montarVideo.js` (`urlsDoPlano` → `montarVideo` → `salvarVideoMontado`). O vídeo final vai para `videos-renderizados/<workspace>/<video>/video.mp4` (ou `.webm`) e o status vira `pronto`.

Vídeos duplicados: `hash_conteudo` (texto + voz + modelo + imagens). O mesmo conteúdo devolve o vídeo existente sem gastar cota.

## Trocar de fornecedor

- Texto/voz: escreva um adaptador em `supabase/functions/_shared/ia/` que implemente `ProvedorTexto` / `ProvedorVoz` (`provedores.ts`), registre em `fabrica.ts` e defina `IA_PROVEDOR_TEXTO` / `IA_PROVEDOR_VOZ`.
- Montagem na nuvem (pago, opcional): o `plano.json` é independente do montador. Um serviço externo (ex.: Shotstack) ou um worker FFmpeg pode ler o mesmo plano e gravar no mesmo caminho.

## Testes

```
node --experimental-strip-types --test supabase/functions/_shared/tests/video.test.ts
node --test web/src/lib/montador/quadros.test.js
```

Não testado de ponta a ponta: chamada real ao Gemini (feita com a chave do usuário) e gravação no navegador (precisa de um navegador real).
