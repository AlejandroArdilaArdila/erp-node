-- ===================================================================
-- Permisos de erp-node para anular un comprobante de egreso de pago a proveedor
-- (compras etapa 4b, EgresosProveedorService.anular).
--
-- Lo que borra:
--  - llx_bank_url: los enlaces de la línea de banco que se quita (o del pago de Dolibarr que se
--    quita cuando el periodo está cerrado y la línea se reversa).
--  - llx_paiementfourn y llx_paiementfourn_facturefourn: los pagos de Dolibarr que dejó integros al
--    validar egresos suyos (los de erp-node no los tienen).
--  - llx_integros_paiement_rel: la relación egreso → pago de Dolibarr.
--  - Ya concedidos: llx_bank (INSERT, DELETE), llx_integros_accounting_bookkeeping (INSERT,
--    DELETE: asiento borrado o contrario), llx_integros_comprobantes_egresos (UPDATE: estado 20),
--    llx_facture_fourn (UPDATE: vuelve a pendiente), llx_actioncomm, llx_integros_auditoria_cambios,
--    llx_integros_periodo_bloqueo_log (anulado_por_reversa).
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT DELETE ON `mercaboy`.`llx_bank_url` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_paiementfourn` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_paiementfourn_facturefourn` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_paiement_rel` TO 'erp_node'@'127.0.0.1';
