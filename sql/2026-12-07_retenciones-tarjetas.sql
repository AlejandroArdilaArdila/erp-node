-- Retenciones de tarjetas desde erp-node (Contabilidad › Retenciones que me practicaron › Tarjetas),
-- fase 2c-2: redes o bancos y cargue de sus liquidaciones.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- Las notas contables, el libro, los movimientos de banco, el interruptor INTEGROS_RET_TARJETAS
-- (llx_const) y el índice de los archivos (llx_ecm_files) ya tienen sus permisos.
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_ret_tarjeta_red` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_ret_tarjeta_cargue` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
