-- Control de tiempo · Mi jornada en erp-node: horas extra y salidas tardías.
-- Registrar horas extra y justificar una salida tardía crean la solicitud en
-- llx_integrostime_horas_extra (queda pendiente para Nómina → Horas extra). Cambiar una
-- pendiente usa el UPDATE que ya tiene (2026-12-08_nomina-escrituras.sql).
-- Correrlo una vez en la base de mercaboy, con un usuario que pueda dar permisos.

GRANT INSERT ON `mercaboy`.`llx_integrostime_horas_extra` TO 'erp_node'@'127.0.0.1';
