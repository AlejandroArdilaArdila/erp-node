-- =============================================================================
-- erp-node · Categorías: código rápido (llx_categorie.codigo).
-- Código corto opcional de cada categoría: de 1 a 7 letras o números en mayúsculas (lo valida
-- erp-node), único dentro de cada tipo de categoría y empresa. NULL = sin código (el índice único
-- admite varios NULL). Dolibarr no usa la columna: es una extensión propia del ERP.
-- Aditivo e idempotente (se puede ejecutar dos veces).
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, ANTES de publicar
-- la versión de erp-node que lo usa. Revisado: 2026-12-04.
-- El usuario erp_node ya tiene UPDATE e INSERT sobre llx_categorie (2026-12-01_categorias-web.sql).
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_categorie' AND column_name = 'codigo') = 0,
  'ALTER TABLE llx_categorie ADD COLUMN codigo VARCHAR(7) NULL DEFAULT NULL AFTER label', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE()
    AND table_name = 'llx_categorie' AND index_name = 'uk_categorie_codigo') = 0,
  'ALTER TABLE llx_categorie ADD UNIQUE INDEX uk_categorie_codigo (entity, type, codigo)', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
