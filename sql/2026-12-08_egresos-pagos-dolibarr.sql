-- Convivencia con integros (decisión del 2026-12-08): el egreso de pago a proveedores que se hace
-- en erp-node crea también el pago de Dolibarr de cada factura o nota crédito, como integros
-- (registrarPagoFactura), para que integros, Dolibarr y los informes vean lo pagado.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- llx_integros_paiement_rel ya tiene INSERT y DELETE; la anulación ya tiene DELETE sobre los pagos.
GRANT INSERT ON `mercaboy`.`llx_paiementfourn` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_paiementfourn_facturefourn` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
