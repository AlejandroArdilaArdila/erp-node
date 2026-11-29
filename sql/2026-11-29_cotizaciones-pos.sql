-- =============================================================================
-- erp-node · Cotizaciones del POS
--   POST facturepos/cotizacion/{list,detalle,refPorRefLocal,validarEstado}, pos/factures/auditoria → lectura
--   POST facturepos/bloqueoCotizacion   → INSERT/UPDATE llx_facture_extrafields.bloqueo_usuario
--   POST facturepos/cotizacion/encabezado → UPDATE llx_facture (fk_soc, note_private, fk_user_modif)
--   DELETE pos/factures/item/{f}/{i}    → CALL sp_pos_cotizacion_eliminar_item
--   DELETE pos/factures                 → CALL sp_pos_cotizacion_eliminar_factura
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de enrutar los endpoints. Revisado: 2026-11-29.
-- =============================================================================
-- 0) La versión instalada de sp_pos_cotizacion_eliminar_item debe recibir 4
--    parámetros (p_fk_user al final); apipos le pasa 3 y por eso falla (B15).
SELECT specific_name, COUNT(*) AS parametros FROM information_schema.parameters
 WHERE specific_schema = DATABASE()
   AND specific_name IN ('sp_pos_cotizacion_eliminar_item', 'sp_pos_cotizacion_eliminar_factura')
 GROUP BY specific_name;

GRANT UPDATE         ON `mercaboy`.`llx_facture`             TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facture_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_cotizacion_eliminar_item`    TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_cotizacion_eliminar_factura` TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)

SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
