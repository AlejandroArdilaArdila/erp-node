-- ===================================================================
-- Permisos de erp-node para crear y editar los parámetros de una promoción desde la aplicación web
-- (etapa 3, docs/promociones.md: POST /api/web/promociones, PUT /api/web/promociones/:id).
--
-- Mismas escrituras que savePromotion de integros (class/api_promociones.class.php):
--  - llx_integros_promociones: la promoción nueva (INSERT; el UPDATE ya está en
--    2026-12-02_promociones-estado-web.sql).
--  - llx_integros_promociones_almacenes: los almacenes elegidos (INSERT; el DELETE ya está).
--  - llx_integros_promociones_products_descuento: borrar los descuentos del paso 5 cuando una
--    "Compra X lleva Y con descuento" pasa de porcentaje a monto o al revés (UPDATE).
--  - llx_integros_auditoria_cambios (auditoría global por pasos): ya concedido (INSERT) en
--    2026-12-01_categorias-web.sql y otros.
--  - llx_integrospos_wss_events (aviso en cola): ya concedido en 2026-12-01_terminal-pos-web.sql.
--
-- Requiere también 2026-12-02_promociones-estado-web.sql (etapa 2).
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT ON `mercaboy`.`llx_integros_promociones` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_promociones_almacenes` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_integros_promociones_products_descuento` TO 'erp_node'@'127.0.0.1';
