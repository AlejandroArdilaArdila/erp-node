-- Nómina (rama feat/nomina-reglas, 2026-12-11):
--  - Pagar con egreso la prima creada en "Crear Primas" (web/nomina/pagos/prima/:id): marca la prima
--    pagada (UPDATE llx_prima SET fk_egreso, fk_nota). Ya tenía INSERT y DELETE
--    (2026-12-08_nomina-escrituras.sql).
--  - Libro de vacaciones (web/nomina/libro-vacaciones): solicitudes y su historial. Las tablas las
--    crea el ERP clásico al actualizar el módulo de nómina (ya existen en mercaboy). El enlace con
--    Liquidar vacaciones actualiza la solicitud dentro de la misma transacción.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Idempotente. Para otra empresa, cambiar `mercaboy` y, si aplica, el host de erp_node.

GRANT UPDATE ON `mercaboy`.`llx_prima` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_nomina_vacaciones_solicitud` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_nomina_vacaciones_solicitud_log` TO 'erp_node'@'127.0.0.1';
