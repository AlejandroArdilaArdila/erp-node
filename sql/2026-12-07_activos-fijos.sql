-- Activos fijos desde erp-node (Contabilidad › Activos fijos): crear y editar activos y calcular su
-- cronograma de depreciación.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- El cronograma ya tiene UPDATE (sql/2026-12-07_depreciaciones.sql); la auditoría
-- (llx_integros_auditoria_cambios) ya tiene sus permisos. UPDATE del activo también habilita el
-- SELECT ... FOR UPDATE con que se bloquea al editarlo.
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_activosfijos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_integros_depreciacion_cronograma` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
