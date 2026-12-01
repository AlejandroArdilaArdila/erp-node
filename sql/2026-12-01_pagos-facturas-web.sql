-- ===================================================================
-- Permisos de erp-node para registrar pagos de facturas de cliente con recibo de caja en la
-- aplicación web (/api/web/facturas/pagos), con las mismas escrituras que
-- custom/integros/facture/paiement.php (Paiement::create y addPaymentToBank de Dolibarr,
-- ContabilidadPagos::guardarPago y el asiento recibo_caja del motor de integros):
--  - llx_paiement, llx_paiement_facture: el pago y su reparto por factura.
--  - llx_facture: marcarla pagada (paye, fk_statut, date_closing, fk_user_closing).
--  - llx_bank, llx_bank_url: la línea de banco y sus enlaces al pago y al tercero.
--  - llx_integros_recibo_caja y su detalle y métodos de pago: el recibo de caja.
--  - llx_integros_accounting_bookkeeping: el asiento (los triggers de la tabla siguen rechazando
--    periodos cerrados).
-- La agenda (llx_actioncomm) y la auditoría ya las dan los scripts de terceros y de toma física.
-- erp_node ya tiene SELECT sobre toda la base.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE ON `mercaboy`.`llx_paiement` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_paiement_facture` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_facture` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_bank` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_bank_url` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_recibo_caja` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_recibo_caja_detail` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_recibo_caja_metodos_pago` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_accounting_bookkeeping` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_actioncomm` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_actioncomm_resources` TO 'erp_node'@'127.0.0.1';
