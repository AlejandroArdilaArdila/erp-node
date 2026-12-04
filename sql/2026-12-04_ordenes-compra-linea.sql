-- =============================================================================
-- erp-node · Órdenes de compra por línea: línea elegida y descuento global informativo.
--  - erp_fk_linea: categoría de proveedor (llx_categorie tipo 1, la "línea") con la que se armó la
--    orden. La grilla de productos de la orden lista los de esa línea más los del proveedor.
--  - erp_descuento_global: % de descuento que el proveedor concede sobre toda la orden. Es solo
--    informativo: NO cambia los totales de la orden; se aplica al hacer el egreso. Si es mayor que
--    cero, la orden exige observaciones (note_public).
-- Van en llx_commande_fournisseur y no en sus extrafields porque Dolibarr borra y vuelve a crear la
-- fila de extrafields al guardar desde su ficha (perdería las columnas que no conoce).
-- Aditivo e idempotente (se puede ejecutar dos veces).
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, ANTES de publicar
-- la versión de erp-node que lo usa. Revisado: 2026-12-04.
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_commande_fournisseur' AND column_name = 'erp_fk_linea') = 0,
  'ALTER TABLE llx_commande_fournisseur ADD COLUMN erp_fk_linea INT NULL DEFAULT NULL', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_commande_fournisseur' AND column_name = 'erp_descuento_global') = 0,
  'ALTER TABLE llx_commande_fournisseur ADD COLUMN erp_descuento_global DECIMAL(7,4) NULL DEFAULT NULL',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Un producto que el proveedor aún no tenía: erp-node le crea su precio (llx_product_fournisseur_price).
GRANT INSERT, UPDATE ON `mercaboy`.`llx_commande_fournisseur` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_product_fournisseur_price` TO 'erp_node'@'127.0.0.1';
