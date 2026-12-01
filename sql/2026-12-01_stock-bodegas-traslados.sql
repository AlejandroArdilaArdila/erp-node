-- ===================================================================
-- Permisos de erp-node para Stock y almacenes de la aplicación web: ficha de bodega
-- (/api/web/stock/bodegas) y traslados internos (/api/web/stock/traslados), con las mismas
-- escrituras que product/stock/card.php (Entrepot::create/update + trigger WAREHOUSE_* de integros)
-- y trasladoInterno.php (api_traslados de integros + Product::correct_stock):
--  - llx_entrepot: crear y editar bodegas (el FOR UPDATE de la ficha también exige UPDATE).
--  - llx_entrepot_extrafields e llx_integros_centros_costos: centro de costos de la bodega (solo
--    con MAIN_INFO_COSTCENTER).
--  - llx_integros_traslado y su detalle: encabezado TRAS- y líneas.
--  - llx_stock_mouvement, llx_product_stock y llx_product (pmp, stock): los movimientos de salida
--    y entrada. Si ya se aplicaron los permisos de la toma física, se repiten (GRANT es idempotente).
-- La auditoría (llx_integros_auditoria_cambios) ya la da sql/2026-12-01_ficha-terceros-web.sql.
-- erp_node ya tiene SELECT sobre toda la base.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE ON `mercaboy`.`llx_entrepot` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_entrepot_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_centros_costos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_traslado` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_traslado_det` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_stock_mouvement` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_stock_mouvement_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_product_stock` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_product` TO 'erp_node'@'127.0.0.1';
