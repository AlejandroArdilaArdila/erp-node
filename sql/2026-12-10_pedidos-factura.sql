-- ===================================================================
-- Permisos de erp-node para crear la factura desde el pedido de venta (Pedidos PD3: «Crear
-- factura» de la ficha, confirmProducts.php de integros).
--
-- Lo que escribe:
--  - El contacto «Cliente» del pedido como contacto de facturación de la factura
--    (add_contact BILLING): llx_element_contact (INSERT).
--  - Las líneas del pedido facturadas (status 1 y la factura): llx_commandedet_extrafields
--    (INSERT, para las líneas que no tienen la fila de campos adicionales).
--  - Ya concedidos: llx_facture, llx_facturedet y sus campos adicionales (INSERT),
--    llx_commandedet_extrafields (UPDATE), llx_element_element, llx_actioncomm,
--    llx_actioncomm_resources, llx_integros_auditoria_cambios (INSERT).
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT ON `mercaboy`.`llx_element_contact` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_commandedet_extrafields` TO 'erp_node'@'127.0.0.1';
