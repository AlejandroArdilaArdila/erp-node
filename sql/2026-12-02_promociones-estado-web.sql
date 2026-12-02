-- ===================================================================
-- Permisos de erp-node para lanzar, suspender y eliminar promociones desde la aplicación web
-- (etapa 2, docs/promociones.md: POST /api/web/promociones/:id/lanzar|suspender, DELETE :id).
--
-- Mismas escrituras que updateStatus y delete-prom de integros (class/api_promociones.class.php):
--  - llx_integros_promociones: estado e historial (UPDATE) y la promoción (DELETE).
--  - Tablas hijas que se borran con la promoción, incluidos los almacenes y los regalos que integros
--    dejaba (los almacenes además le impedían borrar la promoción por la llave foránea).
--  - llx_integrospos_wss_events (aviso en cola): ya concedido en 2026-12-01_terminal-pos-web.sql.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT UPDATE, DELETE ON `mercaboy`.`llx_integros_promociones` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_products` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_products_regalos` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_products_descuento` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_categories` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_customers` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_categories_suppliers` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_suppliers` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_promociones_almacenes` TO 'erp_node'@'127.0.0.1';
