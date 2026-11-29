-- =============================================================================
-- erp-node · Cobros Bold del POS
--   POST bold/qr, bold/datafono → INSERT llx_integrospos_bold_transacciones
--   GET bold/transaccion/{ref}, POST /bold/webhook → UPDATE del cobro
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integrospos_bold_transacciones` TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)
