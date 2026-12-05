-- ===================================================================
-- Permisos de erp-node para administrar usuarios desde la aplicación web
-- (/api/web/usuarios: crear, editar, activar/desactivar, cambiar clave y eliminar).
--
-- Mismas escrituras que User::create/update/setstatus/setPassword/delete de Dolibarr:
--  - llx_user: la fila del usuario.
--  - Datos propios que se borran con el usuario (TABLAS_PROPIAS en
--    libs/domain/src/auth/administracion-usuarios.repositorio.ts): permisos, grupos,
--    preferencias, favoritos, disposición del inicio, clicktodial, alertas, tokens y extrafields.
--  - llx_actioncomm y llx_actioncomm_resources (eventos AC_USER_*): ya concedidos para la venta
--    nativa (2026-11-30_venta-nativa-permisos.sql); se repiten por si ese script no se aplicó.
--  - llx_personal_access_tokens (cerrar sesiones): ya concedido para la sesión del POS.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_user` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_user_extrafields` TO 'erp_node'@'127.0.0.1';

-- Datos propios (solo se borran con el usuario)
GRANT DELETE ON `mercaboy`.`llx_user_rights` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_usergroup_user` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_user_param` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_bookmark` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_boxes` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_user_clicktodial` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_user_alert` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_oauth_token` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_integros_user_token` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_personal_access_tokens` TO 'erp_node'@'127.0.0.1';

-- Eventos de auditoría AC_USER_*
GRANT INSERT, UPDATE ON `mercaboy`.`llx_actioncomm` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_actioncomm_resources` TO 'erp_node'@'127.0.0.1';
