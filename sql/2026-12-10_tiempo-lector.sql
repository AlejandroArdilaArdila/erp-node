-- Control de tiempo · Lector biométrico en erp-node.
-- Vincular un empleado crea o cambia su fila en llx_integrostime_dispositivo_empleado;
-- desvincular a alguien que nunca llegó al lector la borra. Sincronizar, enrolar huella o
-- rostro y desvincular del lector dejan un comando en llx_integrostime_dispositivo_comando
-- para el agente local.
-- Correrlo una vez en la base de mercaboy, con un usuario que pueda dar permisos.

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integrostime_dispositivo_empleado` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integrostime_dispositivo_comando` TO 'erp_node'@'127.0.0.1';
