-- ===================================================================
-- Permisos de erp-node para pagar facturas de proveedor con comprobante de egreso de integros
-- (compras etapa 4a, EgresosProveedorService).
--
-- Lo que escribe:
--  - llx_integros_comprobantes_egresos_detail: las facturas que paga el egreso (INSERT).
--  - llx_integros_comprobantes_egresos_metodos_pago: las cuentas de donde sale el dinero (INSERT).
--  - Ya concedidos: llx_integros_comprobantes_egresos (INSERT, UPDATE),
--    llx_integros_accounting_bookkeeping (asiento certificado_egreso), llx_bank y llx_bank_url
--    (salida de dinero), llx_facture_fourn (factura pagada), llx_actioncomm,
--    llx_actioncomm_resources (evento "cambió a pagada"), llx_integros_auditoria_cambios,
--    llx_integros_periodo_bloqueo_log.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT ON `mercaboy`.`llx_integros_comprobantes_egresos_detail` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_comprobantes_egresos_metodos_pago` TO 'erp_node'@'127.0.0.1';
