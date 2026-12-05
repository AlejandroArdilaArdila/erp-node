-- =============================================================================
-- erp-node · Apertura, observaciones y cierre de caja del POS
--   POST /api.php/integrospos/cashcontrol/aperturaCaja     → INSERT
--   POST /api.php/integrospos/cashcontrol/cajaObservacion  → UPDATE (FOR UPDATE)
--   POST /api.php/integrospos/cashcontrol/cierreCaja       → UPDATE
-- Las consultas (cajasHoy, movimientos, getCierreCaja) solo leen: erp-node ya
-- tiene SELECT en toda la base.
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de enrutar estos endpoints a erp-node. Revisado: 2026-11-29.
-- =============================================================================

-- 0) Verificar que la tabla tiene las columnas que usa erp-node:
--    ref_local, device_ape, device_cierre, fk_warehouse, fk_turno, observacion,
--    datos, monto_contado_cajero, efectivo_entregado.
SHOW CREATE TABLE `llx_integrospos_terminal_aperturacierre`;

-- 1) Permisos MÍNIMOS. UPDATE también lo exige MySQL para SELECT ... FOR UPDATE.
--    GET_LOCK (candado por usuario) no necesita permisos.
--    Ajustar la base y el host si erp-node se conecta desde otra IP.
GRANT INSERT, UPDATE ON `mercaboy_erp_24`.`llx_integrospos_terminal_aperturacierre`
  TO 'erp_node'@'192.168.254.212';

-- Verificación:
SHOW GRANTS FOR 'erp_node'@'192.168.254.212';

-- 2) Recomendado (aparte, con el equipo): índice único en ref_local,
--    ver sql/2026-11-29_aperturas-ref-local-unico.sql.
