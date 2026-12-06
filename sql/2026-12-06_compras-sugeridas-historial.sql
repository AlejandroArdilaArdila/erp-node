-- Compras sugeridas, etapa 3c: historial de análisis desde erp-node.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- "Guardar análisis" inserta y "Eliminar" borra (ya tiene SELECT sobre mercaboy.*).

GRANT INSERT, DELETE ON `mercaboy`.`llx_informes_compras_historial` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
