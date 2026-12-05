-- ===================================================================
-- Permisos de erp-node para validar facturas de proveedor desde la aplicación web (facturas de
-- proveedor etapa 3a: revisiones previas, consecutivo, efectos de la validación y recálculo de
-- totales y retenciones).
--
-- Lo que escribe FacturasProveedorValidacionService (y EfectosValidacionCompraService):
--  - llx_integros_activosfijos: los activos fijos de las líneas pasan a "en uso" (UPDATE).
--  - llx_product_fournisseur_price: el precio del proveedor de cada producto comprado (UPDATE;
--    INSERT y DELETE ya concedidos).
--  - llx_product_fournisseur_price_log: el historial de ese precio (INSERT; DELETE ya concedido).
--  - llx_product_fournisseur_price_extrafields: flete e impuestos especiales por unidad del precio
--    del proveedor (INSERT, UPDATE).
--  - llx_integros_productos_precios: la propuesta anterior del producto queda descartada
--    (UPDATE; INSERT y DELETE ya concedidos).
--  - llx_ewm_bodega_inicial: el ingreso a la bodega inicial de EWM (INSERT).
--  - Ya concedidos: llx_facture_fourn (ref, estado y totales), llx_facture_fourn_extrafields,
--    llx_facture_fourn_det_extrafields, llx_product (costo), llx_product_extrafields (impuestos
--    especiales), llx_actioncomm, llx_actioncomm_resources, llx_integros_periodo_bloqueo_log.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT UPDATE ON `mercaboy`.`llx_integros_activosfijos` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_product_fournisseur_price` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_product_fournisseur_price_log` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_product_fournisseur_price_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_integros_productos_precios` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_ewm_bodega_inicial` TO 'erp_node'@'127.0.0.1';
