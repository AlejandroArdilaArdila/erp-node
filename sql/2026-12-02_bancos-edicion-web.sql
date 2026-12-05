-- ===================================================================
-- Permisos de erp-node para crear, editar, habilitar / deshabilitar y eliminar cuentas bancarias y
-- cajas desde la aplicación web (bancos etapa 2, /api/web/bancos…; mismas escrituras que la ficha
-- de integros custom/integros/bank/card.php con Account::create / update / delete de Dolibarr):
--  - llx_bank_account: la cuenta (INSERT, UPDATE, DELETE).
--  - llx_bank_account_extrafields: uso, medio de pago DIAN y tercero del banco (INSERT, UPDATE, DELETE).
--  - llx_bank: el movimiento del saldo inicial (INSERT ya concedido; DELETE al eliminar la cuenta).
--  - llx_categorie_account y llx_integros_auditoria_cambios: ya concedidos.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_bank_account` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_bank_account_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_bank` TO 'erp_node'@'127.0.0.1';
