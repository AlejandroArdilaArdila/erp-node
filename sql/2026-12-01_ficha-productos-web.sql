-- ===================================================================
-- Permisos de erp-node para la ficha de productos de la aplicación web (/api/web/productos/:id),
-- con las mismas escrituras que custom/integros/product/card.php, Product::create/update/delete y
-- sus triggers (precios de integros, integrosecommerce):
--  - llx_product, llx_product_extrafields, llx_product_price: crear, editar y eliminar (INSERT y
--    UPDATE ya los da el alta de productos del POS).
--  - llx_categorie_product: categorías del producto.
--  - llx_integros_productos_precios: historial de precios para reimprimir etiquetas.
--  - llx_integrosecommerce_product: cola de la tienda en línea.
--  - Tablas que Product::delete limpia con el producto: traducciones, precios por cliente y de
--    proveedor (con su historial) e impuestos especiales.
-- La agenda y la auditoría ya las da sql/2026-12-01_ficha-terceros-web.sql. erp_node ya tiene
-- SELECT sobre toda la base.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_product` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_product_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_product_price` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_product_barcode` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_product` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_integros_productos_precios` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integrosecommerce_product` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_product_lang` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_product_customer_price` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_product_customer_price_log` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_product_fournisseur_price` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_product_fournisseur_price_log` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_product_impuestos_extra` TO 'erp_node'@'127.0.0.1';
