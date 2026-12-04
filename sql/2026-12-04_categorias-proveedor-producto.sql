-- =============================================================================
-- erp-node · Categorías de proveedor en los productos (llx_erp_categorie_proveedor_producto).
-- Un producto, además de sus categorías de producto (llx_categorie_product, tipo 0), puede tener
-- categorías de proveedor (tipo 1, las "líneas"), para listar y comprar los productos de una línea.
-- Tabla propia y no llx_categorie_product porque el catálogo del POS, la tienda y otros procesos
-- de Dolibarr e integros leen esa tabla sin mirar el tipo y mostrarían la línea como categoría del
-- producto.
-- Las claves foráneas borran el vínculo cuando se borra el producto o la categoría, también si
-- los borra Dolibarr (que no conoce la tabla).
-- Aditivo e idempotente (se puede ejecutar dos veces).
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, ANTES de publicar
-- la versión de erp-node que lo usa. Revisado: 2026-12-04.
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `llx_erp_categorie_proveedor_producto` (
  `fk_categorie` INT NOT NULL COMMENT 'llx_categorie.rowid, de tipo 1 (proveedor)',
  `fk_product`   INT NOT NULL COMMENT 'llx_product.rowid',
  PRIMARY KEY (`fk_categorie`, `fk_product`),
  KEY `idx_erp_catprovprod_producto` (`fk_product`),
  CONSTRAINT `fk_erp_catprovprod_categorie` FOREIGN KEY (`fk_categorie`)
    REFERENCES `llx_categorie` (`rowid`) ON DELETE CASCADE,
  CONSTRAINT `fk_erp_catprovprod_product` FOREIGN KEY (`fk_product`)
    REFERENCES `llx_product` (`rowid`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

GRANT SELECT, INSERT, DELETE ON `mercaboy`.`llx_erp_categorie_proveedor_producto` TO 'erp_node'@'127.0.0.1';

-- Consulta útil:
--   SELECT c.label, p.ref FROM llx_erp_categorie_proveedor_producto v
--     JOIN llx_categorie c ON c.rowid = v.fk_categorie JOIN llx_product p ON p.rowid = v.fk_product;
