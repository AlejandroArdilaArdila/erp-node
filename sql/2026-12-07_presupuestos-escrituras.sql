-- ===================================================================
-- Permisos de erp-node para editar presupuestos (cotizaciones) desde la aplicación web: crear el
-- borrador, agregar/editar/quitar líneas, cambiar la cabecera y las notas, validar, volver a
-- borrador y eliminar (PresupuestosEdicionService, presupuestos etapa B).
--
-- Lo que escriben:
--  - llx_propal: el presupuesto (INSERT, UPDATE; DELETE al eliminarlo).
--  - llx_propaldet: las líneas (INSERT, UPDATE, DELETE).
--  - llx_propal_extrafields, llx_propaldet_extrafields: DELETE al quitar una línea o eliminar.
--  - llx_element_contact, llx_categorie_propal: DELETE al eliminar el presupuesto.
--  - Ya concedidos: llx_actioncomm, llx_actioncomm_resources, llx_integros_auditoria_cambios,
--    llx_element_element (DELETE), llx_ecm_files (renombrar o borrar la carpeta de documentos).
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_propal` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_propaldet` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_propal_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_propaldet_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_element_contact` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categorie_propal` TO 'erp_node'@'127.0.0.1';
