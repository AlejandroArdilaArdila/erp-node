-- ===================================================================
-- Permisos de erp-node para Categorías de la aplicación web (/api/web/categorias), con las mismas
-- escrituras que categories/card.php, edit.php y viewcat.php (Categorie::create/update/delete,
-- add_type y del_type):
--  - llx_categorie: crear, editar, mover y eliminar categorías (al eliminar, sus subcategorías
--    pasan al padre: UPDATE fk_parent).
--  - Tablas de vínculo de cada tipo: agregar y quitar elementos. llx_categorie_product ya lo da
--    sql/2026-12-01_ficha-productos-web.sql (se repite: GRANT es idempotente).
--  - llx_categorie_lang y llx_categories_extrafields: se borran con la categoría.
-- La auditoría (llx_integros_auditoria_cambios) ya la da sql/2026-12-01_ficha-terceros-web.sql y
-- la cola de la tienda (llx_integrosecommerce_product), sql/2026-12-01_ficha-productos-web.sql.
-- erp_node ya tiene SELECT sobre toda la base.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_categorie` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_product` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_fournisseur` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_societe` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_contact` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_account` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_user` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_categorie_warehouse` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categorie_lang` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categories_extrafields` TO 'erp_node'@'127.0.0.1';
