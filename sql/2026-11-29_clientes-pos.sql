-- =============================================================================
-- erp-node · Clientes del POS
--   POST /api.php/integrospos/customers/clients → lectura + CALL
--        sp_pos_actualizar_puntos_fidelizacion(0) (vence puntos caducados, como
--        mucho una vez por minuto)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de enrutar el endpoint. Revisado: 2026-11-29.
-- =============================================================================
SHOW CREATE PROCEDURE `sp_pos_actualizar_puntos_fidelizacion`;

GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_actualizar_puntos_fidelizacion` TO 'erp_node'@'localhost';
GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_actualizar_puntos_fidelizacion` TO 'erp_node'@'127.0.0.1';

SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
