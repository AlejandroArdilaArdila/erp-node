-- ===================================================================
-- Permisos de erp-node para elegir los clientes, proveedores y sus categorías de una promoción
-- desde la aplicación web (pasos 2 y 3 de integros, docs/promociones.md: etapa 4,
-- /api/web/promociones/:id/terceros/… y /api/web/promociones/:id/categorias/…).
--
-- Mismas escrituras que procesarClientesPromo y procesarCategorias de integros
-- (class/api_promociones.class.php):
--  - llx_integros_promociones_customers / _suppliers: clientes y proveedores elegidos (INSERT; el
--    DELETE ya está en 2026-12-02_promociones-estado-web.sql).
--  - llx_integros_promociones_categories / _categories_suppliers: categorías elegidas (INSERT;
--    DELETE ya concedido).
--  - llx_integros_promociones_terceros_audit: auditoría de terceros (INSERT).
--  - Quitar un proveedor retira productos del paso 4: DELETE en _products y _products_regalos e INSERT
--    en _products_audit ya concedidos (estado y productos).
--  - llx_integros_auditoria_cambios y llx_integrospos_wss_events: ya concedidos.
--
-- Requiere también 2026-12-02_promociones-estado-web.sql, …-parametros-web.sql y …-productos-web.sql.
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT ON `mercaboy`.`llx_integros_promociones_customers` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_promociones_suppliers` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_promociones_categories` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_promociones_categories_suppliers` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_promociones_terceros_audit` TO 'erp_node'@'127.0.0.1';
