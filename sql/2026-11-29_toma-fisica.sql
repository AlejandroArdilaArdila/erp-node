-- =============================================================================
-- erp-node · Toma física de inventario
--   guardarLinea / inicializarToma → INSERT/UPDATE/DELETE llx_integros_tomafisica_det,
--                                     DELETE llx_integros_tomafisica_noencontrados
--   cerrarToma → INSERT llx_integros_tomafisica, UPDATE de las líneas y no encontrados,
--                corrección de stock (permisos de sql/2026-11-29_productos-pos.sql)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
GRANT INSERT                 ON `mercaboy`.`llx_integros_tomafisica`                TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_tomafisica_det`            TO 'erp_node'@'127.0.0.1';
GRANT UPDATE, DELETE         ON `mercaboy`.`llx_integros_tomafisica_noencontrados`  TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)
