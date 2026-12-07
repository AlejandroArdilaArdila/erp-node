-- Consolidación de las retenciones que le practicaron a la empresa desde erp-node
-- (Contabilidad › Retenciones › Consolidar), fase 2.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- La nota contable usa las tablas de notas y del libro (ya tienen permiso); la configuración va en
-- llx_const (ya tiene permiso). Anular solo cambia el estado de la consolidación.
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_ret_consolidacion` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_ret_consolidacion_det` TO 'erp_node'@'127.0.0.1';
