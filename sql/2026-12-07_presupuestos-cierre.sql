-- ===================================================================
-- Permisos de erp-node para cerrar presupuestos desde la aplicación web (presupuestos etapa C1):
-- cerrar firmado o no firmado, clasificar facturado y reabrir. Firmar crea el pedido de venta como
-- el trigger propalCloseSigned de integros (PedidoDesdePresupuestoService).
--
-- Lo que escriben:
--  - llx_commande_extrafields: los campos adicionales del pedido nuevo (INSERT).
--  - Ya concedidos: llx_propal (UPDATE), llx_societe (UPDATE, marcar como cliente),
--    llx_commande (INSERT, UPDATE), llx_commandedet (INSERT), llx_element_element (INSERT),
--    llx_actioncomm, llx_actioncomm_resources, llx_integros_auditoria_cambios.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT ON `mercaboy`.`llx_commande_extrafields` TO 'erp_node'@'127.0.0.1';
