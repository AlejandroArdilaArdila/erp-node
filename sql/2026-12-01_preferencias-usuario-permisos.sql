-- ===================================================================
-- Permiso de erp-node para guardar preferencias de la aplicación web por usuario
-- (orden y widgets ocultos del tablero de inicio: GET/PUT/DELETE /api/web/tablero/preferencias).
--
-- Se guardan en llx_user_param, la tabla que Dolibarr ya usa para preferencias por usuario
-- (clave única fk_user + param + entity), con claves que empiezan por ERP_WEB_ para no pisar
-- las de Dolibarr. No cambia el esquema.
--
-- Sin este permiso el tablero sigue funcionando en el orden por defecto; solo falla guardar.
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_user_param` TO 'erp_node'@'127.0.0.1';
