-- =============================================================================
-- erp-node · Órdenes de venta y preórdenes del POS
--   POST ordenventa/crear → INSERT/UPDATE llx_commande, INSERT llx_commandedet
--   POST preorden/crear   → INSERT/UPDATE llx_integros_precommande, INSERT de sus líneas y extrafields
--   POST /pedidos/erp/validar-masivo → solo lectura (SELECT ya concedido)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
GRANT INSERT, UPDATE ON `mercaboy`.`llx_commande`                         TO 'erp_node'@'127.0.0.1';
GRANT INSERT         ON `mercaboy`.`llx_commandedet`                      TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_precommande`             TO 'erp_node'@'127.0.0.1';
GRANT INSERT         ON `mercaboy`.`llx_integros_precommandedet`          TO 'erp_node'@'127.0.0.1';
GRANT INSERT         ON `mercaboy`.`llx_integros_precommande_extrafields` TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)
