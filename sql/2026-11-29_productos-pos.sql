-- =============================================================================
-- erp-node · Productos del POS
--   POST products/postCreateProduct → alta/edición del producto, sus códigos de
--        barras y precio, y la corrección de stock (movimiento + existencias)
--   POST products/searchProducto, getProductosByPromo, promocionesEspeciales,
--        validateProduct → solo lectura (SELECT ya concedido)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
GRANT INSERT, UPDATE         ON `mercaboy`.`llx_product`                    TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE         ON `mercaboy`.`llx_product_extrafields`        TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE         ON `mercaboy`.`llx_product_barcode`            TO 'erp_node'@'127.0.0.1';
GRANT INSERT                 ON `mercaboy`.`llx_product_price`              TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_product_stock`              TO 'erp_node'@'127.0.0.1';
GRANT INSERT                 ON `mercaboy`.`llx_stock_mouvement`            TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE         ON `mercaboy`.`llx_stock_mouvement_extrafields` TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)
