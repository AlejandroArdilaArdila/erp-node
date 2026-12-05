-- S10: límite de intentos fallidos de PIN de supervisor (POST pos/autorizacion).
-- Opcional: sin estas constantes erp-node usa 5 intentos y 5 minutos de bloqueo.
--   INTEGROSPOS_PIN_MAX_INTENTOS: fallos permitidos por cajero (0 = sin límite).
--   INTEGROSPOS_PIN_MINUTOS_BLOQUEO: minutos de bloqueo al agotarlos.
-- Se cambian desde Configuración > Varios del ERP (llx_const) sin reiniciar erp-node.
INSERT IGNORE INTO llx_const (name, entity, value, type, visible, note)
VALUES
  ('INTEGROSPOS_PIN_MAX_INTENTOS', 1, '5', 'chaine', 1, 'Intentos fallidos de PIN de supervisor por cajero antes de bloquear (0 = sin límite)'),
  ('INTEGROSPOS_PIN_MINUTOS_BLOQUEO', 1, '5', 'chaine', 1, 'Minutos de bloqueo de la autorización por PIN al agotar los intentos');
