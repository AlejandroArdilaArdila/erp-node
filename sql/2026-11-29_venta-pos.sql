-- =============================================================================
-- erp-node · Venta POS
--   POST /api.php/integrospos/pos/ticket/payment → CALL sp_pos_validar_factura_pos
--                                                  (+ UPDATE llx_facture_extrafields
--                                                     bloqueo_usuario / en_pedido)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de enrutar la venta a erp-node. Revisado: 2026-11-29.
-- =============================================================================

-- 0) El procedimiento debe ser el mismo que usa apipos. Con SQL SECURITY DEFINER
--    (por defecto) erp_node solo necesita EXECUTE.
SHOW CREATE PROCEDURE `sp_pos_validar_factura_pos`;

-- 1) Permisos MÍNIMOS. Ajustar la base y el host si erp-node se conecta desde otra IP.
GRANT EXECUTE ON PROCEDURE `mercaboy_erp_24`.`sp_pos_validar_factura_pos` TO 'erp_node'@'192.168.254.212';
GRANT UPDATE ON `mercaboy_erp_24`.`llx_facture_extrafields` TO 'erp_node'@'192.168.254.212';

-- 2) La otra mitad del arreglo de los deadlocks (erp-node ya pone READ COMMITTED):
--    sp_pos_crear_ticket_v1 con SELECT … FOR UPDATE ordenado de los productos.
--    Script: sql/propuestas-apipos/2026-11-28_sp_pos_crear_ticket_v1_bloqueo_ordenado.sql
--    (rama docs/analisis-venta-pos). Probado con 50 ventas simultáneas sin fallas.
--    Sin él, erp-node reintenta los deadlocks, pero siguen ocurriendo.

-- Verificación:
SHOW GRANTS FOR 'erp_node'@'192.168.254.212';
