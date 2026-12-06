-- Compras sugeridas, etapa 3b: editar las fórmulas de pedido por proveedor desde erp-node.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- saveFormula: INSERT ... ON DUPLICATE KEY UPDATE (crear o cambiar) y DELETE ("Sin configurar").

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_proveedor_formula` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
