-- ===================================================================
-- Permisos de erp-node para las facturas de proveedor en borrador desde la aplicación web
-- (facturas de proveedor etapa 2a: crear desde una orden de compra, cambiar la cabecera y eliminar).
--
-- Lo que escribe FacturasProveedorEdicionService:
--  - llx_facture_fourn: la factura (INSERT, UPDATE de la ref. provisional, la cabecera y los
--    totales; DELETE al eliminar el borrador).
--  - llx_facture_fourn_det: las líneas copiadas de la orden (INSERT; DELETE al eliminar).
--  - llx_facture_fourn_extrafields: almacén, centro de costos y CIIU aplicado (INSERT; DELETE).
--  - llx_facture_fourn_det_extrafields: DELETE al eliminar.
--  - llx_element_element: el vínculo orden → factura (INSERT; DELETE ya concedido).
--  - llx_integros_remision_fourn: UPDATE (liberar la remisión de entrada al eliminar).
--  - llx_categorie_supplier_invoice: DELETE al eliminar.
--  - Ya concedidos: llx_actioncomm, llx_actioncomm_resources, llx_integros_auditoria_cambios,
--    llx_integros_accounting_bookkeeping (DELETE), llx_societe_remise_except (UPDATE, DELETE).
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facture_fourn` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_facture_fourn_det` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_facture_fourn_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_facture_fourn_det_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_element_element` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_integros_remision_fourn` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_categorie_supplier_invoice` TO 'erp_node'@'127.0.0.1';
