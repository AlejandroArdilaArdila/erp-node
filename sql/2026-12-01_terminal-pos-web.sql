-- ===================================================================
-- Permisos de erp-node para la pestaña Terminal POS de la ficha de usuario en la aplicación web
-- (/api/web/usuarios/:id/terminal), con las mismas escrituras que integrospos
-- (backend/terminal/fiche.php, class/cash.class.php y backend/encolarEvento.php):
--  - llx_pos_cash: crear, modificar, marcar en uso/liberar y eliminar la terminal.
--  - llx_pos_users, llx_pos_cash_sucursal, llx_pos_cash_sucursal_almacen: lo que Cash::delete borra
--    junto con la terminal.
--  - llx_integrospos_wss_events: evento TerminalCambiada en cola si el POS no estaba conectado.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_pos_cash` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_pos_users` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_pos_cash_sucursal` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_pos_cash_sucursal_almacen` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integrospos_wss_events` TO 'erp_node'@'127.0.0.1';
