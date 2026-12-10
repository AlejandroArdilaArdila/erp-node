-- Control de tiempo en la web, Registros (CT1): eliminar una marcación la anula
-- (UPDATE llx_integrostime_registro SET status = 0), como registros_list_ajax.php del ERP actual.
-- erp_node solo tenía SELECT sobre esa tabla. Aditivo; lo corre el usuario con un usuario
-- administrador de MySQL.
GRANT UPDATE ON `mercaboy`.`llx_integrostime_registro` TO 'erp_node'@'127.0.0.1';
