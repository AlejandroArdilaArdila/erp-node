-- ===================================================================
-- Permisos de erp-node para Configuración › Bloqueos de periodos, etapa 3 (informes y avisos)
-- (/api/web/contabilidad/bloqueos/:id/acta, :id/anexo, simulacion, tardios, radian…, y el cierre
-- automático de CierreAutomaticoService):
--  - llx_integros_radian_documento: cargar el listado de la DIAN (INSERT, UPDATE) y marcar un
--    documento como revisado (UPDATE). El SELECT ya está en la etapa 2.
--  - llx_informes_notificacion: avisos de la campana del cierre automático y de los documentos
--    tardíos (SELECT para no repetirlos, INSERT).
--  - Lecturas (SELECT): plan de cuentas (nombres del acta y del anexo) y permisos de usuarios y
--    grupos (a quién avisar cuando no hay destinatarios configurados).
--  - llx_const (umbrales y responsables de tardíos): INSERT y DELETE ya están concedidos.
--  - El cierre automático crea el bloqueo con los permisos de la etapa 2
--    (2026-12-04_bloqueos-periodos-operacion.sql).
-- Si erp_node ya tiene SELECT sobre toda la base, sobran las lecturas.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT SELECT, INSERT, UPDATE ON `mercaboy`.`llx_integros_radian_documento` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT ON `mercaboy`.`llx_informes_notificacion` TO 'erp_node'@'127.0.0.1';

GRANT SELECT ON `mercaboy`.`llx_accounting_account` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_rights_def` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_user_rights` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_usergroup_rights` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_usergroup_user` TO 'erp_node'@'127.0.0.1';
