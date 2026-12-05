-- ===================================================================
-- Permisos de erp-node para editar los productos de una promoción desde la aplicación web
-- (pasos 4 y 5 de integros, docs/promociones.md: /api/web/promociones/:id/productos… y
-- /api/web/promociones/:id/descuentos).
--
-- Mismas escrituras que procesarProductosPromo, actualizarProductosPromo, procesarRegalosProducto y
-- guardarDescuentoProductosPromo de integros (class/api_promociones.class.php):
--  - llx_integros_promociones_products: agregar productos y cambiar sus cantidades o su descuento
--    (INSERT, UPDATE; el DELETE ya está en 2026-12-02_promociones-estado-web.sql).
--  - llx_integros_promociones_products_regalos: regalos de cada producto (INSERT, UPDATE; DELETE ya).
--  - llx_integros_promociones_products_descuento: productos con descuento del paso 5 (INSERT; UPDATE
--    en 2026-12-02_promociones-parametros-web.sql y DELETE ya concedidos).
--  - llx_integros_promociones_products_audit: auditoría de productos (INSERT).
--  - llx_integros_auditoria_cambios y llx_integrospos_wss_events: ya concedidos.
--
-- Requiere también 2026-12-02_promociones-estado-web.sql y 2026-12-02_promociones-parametros-web.sql.
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_promociones_products` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_promociones_products_regalos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_promociones_products_descuento` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_promociones_products_audit` TO 'erp_node'@'127.0.0.1';
