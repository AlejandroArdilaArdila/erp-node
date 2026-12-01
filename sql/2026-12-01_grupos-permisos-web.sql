-- ===================================================================
-- Permisos de erp-node para grupos, permisos y pestañas de la ficha de usuario en la aplicación
-- web (/api/web/grupos y /api/web/usuarios/:id/{permisos,grupos,notas,documentos,tokens}).
--
-- Mismas escrituras que User/UserGroup::addrights/delrights, SetInGroup/RemoveFromGroup,
-- UserGroup::create/update/delete y el índice de documentos (addFileIntoDatabaseIndex):
--  - llx_user_rights, llx_usergroup_rights: conceder y quitar permisos.
--  - llx_usergroup, llx_usergroup_user: grupos y sus miembros.
--  - llx_ecm_files: índice de los documentos del usuario (documents/users/<id>).
--  - llx_user (notas) y llx_oauth_token (revocar tokens): ya concedidos en
--    2026-12-01_usuarios-web-permisos.sql.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, DELETE ON `mercaboy`.`llx_user_rights` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_usergroup_rights` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_usergroup` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_usergroup_user` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_ecm_files` TO 'erp_node'@'127.0.0.1';
