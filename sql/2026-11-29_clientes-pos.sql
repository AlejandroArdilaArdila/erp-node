-- =============================================================================
-- erp-node · Clientes del POS
--   POST customers/clients            → lectura + CALL sp_pos_actualizar_puntos_fidelizacion(0)
--   POST customers/createClientPos     → INSERT llx_societe / llx_societe_extrafields
--   POST customers/updateClientPos     → UPDATE llx_societe / llx_societe_extrafields
--   POST pos/client/pendingInvoices    → solo lectura
--   POST puntosfidelizacion/redimirPuntos → UPDATE de lotes (FOR UPDATE) e INSERT de la redención
--   POST puntosfidelizacion/productoPuntos → solo lectura
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de enrutar el endpoint. Revisado: 2026-11-29.
-- =============================================================================
SHOW CREATE PROCEDURE `sp_pos_actualizar_puntos_fidelizacion`;

GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_actualizar_puntos_fidelizacion` TO 'erp_node'@'localhost';
GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_actualizar_puntos_fidelizacion` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_societe`                         TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_societe_extrafields`             TO 'erp_node'@'127.0.0.1';
GRANT UPDATE         ON `mercaboy`.`llx_pos_puntos_fidelizacion_detalle` TO 'erp_node'@'127.0.0.1';
GRANT INSERT         ON `mercaboy`.`llx_pos_puntos_fidelizacion_redimidos` TO 'erp_node'@'127.0.0.1';
-- (Repetir las 4 líneas para 'erp_node'@'localhost' si se usa socket.)

SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
