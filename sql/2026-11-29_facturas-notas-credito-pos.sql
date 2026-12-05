-- =============================================================================
-- erp-node · Listado y detalle de facturas y notas crédito del POS
--   POST facturepos/cancelarfactura → CALL sp_pos_nota_credito_crear (SQL SECURITY DEFINER)
--   POST facturepos/detalleFactura, facturesPerUser, facturesPerProduct, pos/factures/list
--        → solo lectura (SELECT ya concedido) y CALL sp_pos_actualizar_puntos_fidelizacion (ya concedido)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_nota_credito_crear` TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)
