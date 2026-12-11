-- Nómina (rama feat/nomina-reglas, 2026-12-11):
--  - Pagar con egreso la prima creada en "Crear Primas" (web/nomina/pagos/prima/:id): marca la prima
--    pagada (UPDATE llx_prima SET fk_egreso, fk_nota). Ya tenía INSERT y DELETE
--    (2026-12-08_nomina-escrituras.sql).
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Idempotente. Para otra empresa, cambiar `mercaboy` y, si aplica, el host de erp_node.

GRANT UPDATE ON `mercaboy`.`llx_prima` TO 'erp_node'@'127.0.0.1';
