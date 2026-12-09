-- Cargue de facturas de proveedor desde el XML de la DIAN (Compras › Cargar XML): guardar la
-- homologación código del proveedor → producto, como integros (setProdFactures).
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- INSERT y UPDATE: la homologación que se elige; DELETE: la que el código tenía con otro producto
-- del mismo NIT (eliminarHomologacionAnterior de integros).
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_productos_homologados` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
