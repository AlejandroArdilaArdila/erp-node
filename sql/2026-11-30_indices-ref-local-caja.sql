-- ===================================================================
-- Índices para buscar por refLocal en las entradas/salidas de caja y por ref en los recibos de caja.
--
-- La deduplicación de entradas/salidas (sp_pos_entrada_salida_crear y su port) y la de recibos de
-- caja (B49, DocumentosCajaRepositorio.reciboPorRefLocal) buscan por llx_pos_entrada_salidas.ref_local
-- y unen con llx_integros_recibo_caja.ref, que no tienen índice: hoy recorren la tabla completa en cada
-- movimiento, y las dos crecen sin límite. No son UNIQUE: puede haber repetidos históricos (B49).
--
-- Aplicar en la base de cada cliente, fuera de horas pico (InnoDB los crea en línea).
-- Antes, comprobar que no existan: SHOW INDEX FROM llx_pos_entrada_salidas; SHOW INDEX FROM llx_integros_recibo_caja;
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace ALTER/CREATE desde código.
-- ===================================================================

CREATE INDEX idx_pos_entrada_salidas_ref_local ON `mercaboy`.`llx_pos_entrada_salidas` (ref_local);
CREATE INDEX idx_integros_recibo_caja_ref ON `mercaboy`.`llx_integros_recibo_caja` (ref);
