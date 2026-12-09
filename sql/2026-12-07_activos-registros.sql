-- Inmuebles, vehículos y pólizas de los activos fijos desde erp-node
-- (Contabilidad › Activos fijos › Inmuebles, Vehículos y Pólizas): crearlos y editarlos.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- La auditoría (llx_integros_auditoria_cambios) ya tiene sus permisos. UPDATE también habilita el
-- SELECT ... FOR UPDATE con que se bloquea el registro al editarlo.
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_activosfijosinmuebles` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_activosfijosvehiculos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_polizas` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
