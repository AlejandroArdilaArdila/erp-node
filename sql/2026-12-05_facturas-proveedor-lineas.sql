-- ===================================================================
-- Permisos de erp-node para las líneas y retenciones de las facturas de proveedor en borrador
-- desde la aplicación web (facturas de proveedor etapa 2b, primera parte: agregar, cambiar y
-- quitar líneas y recalcular retefuente, reteIVA y reteICA).
--
-- Lo que escribe FacturasProveedorEdicionService (y RetencionesCompraService):
--  - llx_facture_fourn_det: cambiar una línea, el ajuste del precio y la posición al quitar otra
--    (UPDATE; INSERT y DELETE ya concedidos).
--  - llx_facture_fourn_det_extrafields: la fila de la línea nueva, sus retenciones y el precio
--    anterior (INSERT, UPDATE; DELETE ya concedido).
--  - llx_facture_fourn_extrafields: las retenciones de la cabecera (UPDATE; INSERT y DELETE ya
--    concedidos).
--  - Ya concedidos: llx_facture_fourn (UPDATE de los totales), llx_societe_remise_except (UPDATE),
--    llx_actioncomm, llx_actioncomm_resources, llx_integros_auditoria_cambios.
--  - Solo lectura (SELECT ya concedido en toda la base): plantillas contables, cuentas, UVT,
--    conceptos de reteIVA, tarifas de ICA, exclusiones de grupos de cuenta.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT UPDATE ON `mercaboy`.`llx_facture_fourn_det` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facture_fourn_det_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_facture_fourn_extrafields` TO 'erp_node'@'127.0.0.1';
