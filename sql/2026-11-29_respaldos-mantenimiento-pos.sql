-- =============================================================================
-- erp-node · Respaldos y mantenimiento del POS
--   POST pos/backup/pedido, pos/backup/notaCredito → INSERT … ON DUPLICATE KEY UPDATE
--   POST pos/configuracion/limpiarEventosWss       → DELETE llx_integrospos_wss_events
--   POST pos/configuracion/limpiarAuditoriaAntigua → DELETE llx_pos_auditoria (> 15 días)
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
GRANT INSERT, UPDATE ON `mercaboy`.`llx_pos_backup_pedidos`       TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_pos_backup_notas_credito` TO 'erp_node'@'127.0.0.1';
GRANT DELETE         ON `mercaboy`.`llx_integrospos_wss_events`   TO 'erp_node'@'127.0.0.1';
GRANT DELETE         ON `mercaboy`.`llx_pos_auditoria`            TO 'erp_node'@'127.0.0.1';
-- (Repetir para 'erp_node'@'localhost' si se usa socket.)
