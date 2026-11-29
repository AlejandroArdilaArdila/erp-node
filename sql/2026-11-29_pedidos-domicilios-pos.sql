-- =============================================================================
-- erp-node · Domicilios, datáfono, en_pedido y boletos de sorteo del POS
--   POST pos/ticket/domicilio               → INSERT/UPDATE llx_domicilios
--   POST pos/registrarTransaccion           → INSERT llx_facture_transacciones_datafono
--   POST facturepos/actualizarEnPedido      → INSERT/UPDATE llx_facture_extrafields (ya concedido)
--   POST sorteos/insertarBoletosDirecto     → INSERT llx_pos_sorteo_participacion
--   POST pos/autorizacion, domicilios/getDomiciliosPos → solo lectura (SELECT ya concedido)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
GRANT INSERT, UPDATE ON `mercaboy`.`llx_domicilios`                     TO 'erp_node'@'127.0.0.1';
GRANT INSERT         ON `mercaboy`.`llx_facture_transacciones_datafono` TO 'erp_node'@'127.0.0.1';
GRANT INSERT         ON `mercaboy`.`llx_pos_sorteo_participacion`       TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)
