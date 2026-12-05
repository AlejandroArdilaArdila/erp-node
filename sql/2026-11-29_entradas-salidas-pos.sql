-- =============================================================================
-- erp-node · Entradas/salidas de caja y recibos de caja del POS
--   POST /api.php/integrospos/entradasalidas/create          → CALL sp_pos_entrada_salida_crear
--   POST /api.php/integros/contabilidad/crearReciboCajaPOS   → CALL sp_pos_recibo_caja_crear
--   POST /api.php/integrospos/pos/backup/entradaSalida       → llx_pos_backup_entradas_salidas
--   POST /api.php/integrospos/entradasalidas/serviciosCorresponsal → solo lectura
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de enrutar estos endpoints a erp-node. Revisado: 2026-11-29.
-- =============================================================================

-- 0) Los procedimientos deben existir y ser los mismos que usa apipos
--    (custom/integrospos/sql/procedures/). Con SQL SECURITY DEFINER (el valor
--    por defecto) el usuario que los llama solo necesita EXECUTE.
SHOW CREATE PROCEDURE `sp_pos_entrada_salida_crear`;
SHOW CREATE PROCEDURE `sp_pos_recibo_caja_crear`;
SHOW CREATE TABLE `llx_pos_backup_entradas_salidas`;

-- 1) Permisos MÍNIMOS. Ajustar la base y el host si erp-node se conecta desde otra IP.
GRANT EXECUTE ON PROCEDURE `mercaboy_erp_24`.`sp_pos_entrada_salida_crear` TO 'erp_node'@'192.168.254.212';
GRANT EXECUTE ON PROCEDURE `mercaboy_erp_24`.`sp_pos_recibo_caja_crear`    TO 'erp_node'@'192.168.254.212';
GRANT INSERT, UPDATE ON `mercaboy_erp_24`.`llx_pos_backup_entradas_salidas` TO 'erp_node'@'192.168.254.212';

-- Si algún procedimiento fuera SQL SECURITY INVOKER, erp_node necesitaría
-- además los permisos de las tablas que toca: revisar el SHOW CREATE del paso 0.

-- Verificación:
SHOW GRANTS FOR 'erp_node'@'192.168.254.212';
