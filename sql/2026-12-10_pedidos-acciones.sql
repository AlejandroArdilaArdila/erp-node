-- ===================================================================
-- Permisos de erp-node para los cambios de estado de los pedidos de venta (Pedidos PD2): validar,
-- volver a borrador, clasificar entregado, anular, reabrir, clasificar facturado y eliminar.
--
-- Lo que escriben:
--  - Eliminar el pedido (CommandeIntegros::delete): llx_commande, llx_commandedet,
--    llx_commandedet_extrafields y llx_commande_extrafields (DELETE).
--  - Ya concedidos: llx_commande (UPDATE), llx_societe (UPDATE, marcar como cliente),
--    llx_element_element y llx_element_contact (DELETE), llx_actioncomm,
--    llx_actioncomm_resources, llx_integros_auditoria_cambios (INSERT), llx_ecm_files.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT DELETE ON `mercaboy`.`llx_commande` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_commandedet` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_commandedet_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_commande_extrafields` TO 'erp_node'@'127.0.0.1';
