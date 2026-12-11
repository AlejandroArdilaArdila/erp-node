-- Agenda AG2: crear, modificar, mover, marcar hecho y eliminar eventos.
-- Crear y modificar usan permisos que erp-node ya tiene (llx_actioncomm, llx_actioncomm_resources e
-- llx_integros_auditoria_cambios). Eliminar borra además, como ActionComm::delete, las categorías y
-- los recordatorios del evento.
-- Lo corre el usuario en producción, antes de publicar.

GRANT DELETE ON `mercaboy`.`llx_categorie_actioncomm` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_actioncomm_reminder` TO 'erp_node'@'127.0.0.1';
