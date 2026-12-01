-- ===================================================================
-- Permisos de erp-node para la toma física con concepto de la aplicación web
-- (/api/web/stock/toma; tomaFisica.php y api_tomafisica de integros). Además de los de
-- sql/2026-11-29_toma-fisica.sql (toma del POS) y sql/2026-12-01_stock-bodegas-traslados.sql
-- (movimientos de stock):
--  - llx_integros_tomafisica: UPDATE para anular (estado, quién y cuándo).
--  - llx_integros_auditoria_cambios: UPDATE y DELETE para la auditoría agrupada del conteo, como
--    integrosStockConteoLinea: el conteo de un usuario en los últimos 15 minutos se suma al mismo
--    registro, y se borra si todo volvió a como estaba. Solo esos registros
--    (modulo 'toma_fisica_conteo'); erp-node no toca los demás.
-- erp_node ya tiene SELECT sobre toda la base.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_tomafisica` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_tomafisica_det` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE, DELETE ON `mercaboy`.`llx_integros_tomafisica_noencontrados` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_auditoria_cambios` TO 'erp_node'@'127.0.0.1';
