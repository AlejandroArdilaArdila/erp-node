-- Bodega (EWM) EW4b2: crear remisiones (de salida y de entrada) y agregar o cambiar sus líneas.
-- Cambiar la cabecera y quitar líneas usan permisos que erp-node ya tiene (UPDATE de las cabeceras
-- y DELETE de las líneas, del script 2026-12-10_bodega-remisiones.sql).
-- Lo corre el usuario en producción, antes de publicar.

GRANT INSERT ON `mercaboy`.`llx_integros_remision` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_remisiondet` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_remision_fourn` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_remision_fourn_det` TO 'erp_node'@'127.0.0.1';
