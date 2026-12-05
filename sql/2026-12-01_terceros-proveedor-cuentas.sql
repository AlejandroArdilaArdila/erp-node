-- ===================================================================
-- Permisos de erp-node para las pestañas Proveedor y Métodos de pago de la ficha de terceros en
-- la aplicación web (/api/web/terceros/:id/proveedor y /cuentas):
--  - llx_societe_rib, llx_societe_rib_extrafields: cuentas bancarias del tercero (con su banco ACH
--    y tipo de cuenta, que usan los lotes de pago a proveedores).
--  - llx_societe_remise_supplier: historial del descuento de proveedor.
-- Lo demás (llx_societe, auditoría, agenda, e-commerce) ya lo da
-- sql/2026-12-01_ficha-terceros-web.sql. erp_node ya tiene SELECT sobre toda la base.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_societe_rib` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_societe_rib_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_societe_remise_supplier` TO 'erp_node'@'127.0.0.1';
