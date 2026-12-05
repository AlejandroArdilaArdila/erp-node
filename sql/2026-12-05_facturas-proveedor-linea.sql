-- =============================================================================
-- erp-node · Facturas de proveedor por línea (como las órdenes de compra).
--  - erp_fk_linea: categoría de proveedor (llx_categorie tipo 1, la "línea") con la que se eligió el
--    proveedor al crear la factura sin orden. La grilla de productos de la ficha lista los de esa
--    línea más los del proveedor y los que ya están en la factura.
-- Va en llx_facture_fourn y no en sus extrafields porque Dolibarr borra y vuelve a crear la fila de
-- extrafields al guardar desde su ficha (perdería las columnas que no conoce).
-- Aditivo e idempotente (se puede ejecutar dos veces). Sin GRANT nuevo: erp_node ya tiene
-- INSERT, UPDATE, DELETE sobre llx_facture_fourn (2026-12-05_facturas-proveedor-borrador.sql).
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, ANTES de publicar
-- la versión de erp-node que lo usa (sin la columna, la grilla de la factura falla). Revisado: 2026-12-05.
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_facture_fourn' AND column_name = 'erp_fk_linea') = 0,
  'ALTER TABLE llx_facture_fourn ADD COLUMN erp_fk_linea INT NULL DEFAULT NULL', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
