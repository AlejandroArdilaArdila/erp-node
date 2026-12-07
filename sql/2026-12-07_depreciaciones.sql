-- Depreciaciones del cierre fiscal desde erp-node (Contabilidad › Cierre fiscal › Depreciaciones):
-- contabilizar o revertir cuotas del cronograma y registrar las unidades de los activos por
-- producción.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- El libro contable (INSERT/DELETE), la auditoría (llx_integros_auditoria_cambios) y la bitácora
-- de bloqueos de periodos ya tienen sus permisos. UPDATE del cronograma también habilita el
-- SELECT ... FOR UPDATE con que se bloquean las cuotas del activo.
GRANT UPDATE ON `mercaboy`.`llx_integros_depreciacion_cronograma` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_depreciacion_unidades` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
