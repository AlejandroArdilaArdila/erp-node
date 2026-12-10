-- Tienda en línea · Categorías de la tienda en erp-node (reemplaza
-- custom/integrosecommerce/admin/categorias.php): guardar, quitar y asociar por nombre escriben en
-- llx_integrosecommerce_category. Reenviar los productos usa la cola llx_integrosecommerce_product,
-- que ya tiene permiso (2026-12-01_ficha-productos-web.sql).
-- Correrlo una vez en la base de mercaboy, con un usuario que pueda dar permisos.

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integrosecommerce_category` TO 'erp_node'@'127.0.0.1';
