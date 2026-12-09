-- Resoluciones de facturación en la aplicación web (Administración → Resoluciones de facturación).
-- erp-node crea, edita, activa, desactiva y elimina resoluciones con los mismos datos que
-- custom/integros/admin/setupFacturacion.php. Sin estos permisos, guardar responde "Error interno
-- del servidor" (la consulta SELECT … FOR UPDATE también exige UPDATE en la tabla).
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy` y, si
-- aplica, el host de erp_node.
--
-- Ya tenían permiso: llx_const (interruptores Factura, POS y Precuenta) e
-- llx_integros_auditoria_cambios (auditoría).
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_invoice` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_creditnote` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_debitnote` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_invoice_pos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_creditnote_pos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_invoice_borrador` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_creditnote_borrador` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_cuenta_cobro` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturacione_config_creditnote_cuenta_cobro` TO 'erp_node'@'127.0.0.1';
