-- Control de tiempo · Mi jornada en erp-node (marcar y "¿Emergencia?").
-- Marcar crea la marcación en llx_integrostime_registro y deja su intento (exitoso o
-- rechazado) en llx_integrostime_registro_intento; "¿Emergencia?" reserva la fila de la
-- próxima lectura. El UPDATE de llx_integrostime_registro ya lo dio
-- 2026-12-10_tiempo-registros.sql; el turno que elige un rotativo usa los permisos de
-- Turnos que ya tiene (llx_nomina_turnos_asignacion y su log).
-- Correrlo una vez en la base de mercaboy, con un usuario que pueda dar permisos.

GRANT INSERT ON `mercaboy`.`llx_integrostime_registro` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integrostime_registro_intento` TO 'erp_node'@'127.0.0.1';
