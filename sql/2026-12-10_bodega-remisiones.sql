-- Bodega (EWM) EW4b1: eliminar remisiones en borrador (de salida y de entrada) con sus líneas.
-- Validar usa permisos que erp-node ya tiene (UPDATE de las cabeceras y de llx_societe).
-- Lo corre el usuario en producción, antes de publicar.

GRANT DELETE ON `mercaboy`.`llx_integros_remision` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_remisiondet` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_remision_fourn` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_remision_fourn_det` TO 'erp_node'@'127.0.0.1';
