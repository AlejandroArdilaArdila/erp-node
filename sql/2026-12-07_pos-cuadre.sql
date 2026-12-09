-- Cuadre de caja desde erp-node (Punto de venta › Aperturas y cierres › Cuadre de caja), etapa P2.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- Guardar, cerrar y reabrir el cuadre actualizan llx_integrospos_terminal_aperturacierre y
-- escriben la auditoría global (llx_integros_auditoria_cambios): erp_node ya tiene esos permisos.
-- Solo falta el historial del cuadre:
GRANT INSERT ON `mercaboy`.`llx_integrospos_cuadre_log` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
