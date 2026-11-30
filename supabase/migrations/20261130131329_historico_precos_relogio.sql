-- =====================================================================
-- J Afiliados — 014: correção do histórico de preços.
-- now() é fixo dentro de uma transação: cadastrar um produto e ajustar o
-- preço na mesma operação gerava dois registros com o mesmo coletado_em
-- e a UNIQUE derrubava a operação. Histórico usa clock_timestamp() e não
-- precisa de unicidade (a PK identity já identifica cada registro).
-- =====================================================================
alter table public.historico_precos drop constraint historico_precos_produto_id_coletado_em_fonte_key;
alter table public.historico_precos alter column coletado_em set default clock_timestamp();
