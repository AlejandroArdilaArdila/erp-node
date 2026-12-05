-- ===================================================================
-- Permisos de erp-node para Configuración › Bloqueos de periodos, etapa 1
-- (/api/web/contabilidad/bloqueos…; mismas escrituras que la API bloqueosconf de integros):
--  - llx_const: cierre automático y reglas del cierre (INTEGROS_BLOQUEO_*), como dolibarr_set_const
--    (DELETE + INSERT). También lo usan las pestañas de configuración anteriores.
--  - llx_integros_periodo_bloqueo_log: bitácora de los cambios de configuración (INSERT).
--  - llx_integros_periodo_naturaleza_excepcion: cuentas con saldo contrario permitido
--    (INSERT, UPDATE, DELETE).
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, DELETE ON `mercaboy`.`llx_const` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_periodo_bloqueo_log` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_periodo_naturaleza_excepcion` TO 'erp_node'@'127.0.0.1';
