-- Nómina en la web, turnos (T8c3): confirmar el exceso semanal bloquea la fila de la semana
-- (SELECT ... FOR UPDATE) y la crea o la cambia (INSERT ... ON DUPLICATE KEY UPDATE) en
-- llx_nomina_turnos_exceso_semana. 2026-12-08_nomina-escrituras.sql solo concedió INSERT sobre esa
-- tabla; las dos sentencias exigen además UPDATE. Aditivo; lo corre el usuario con un usuario
-- administrador de MySQL.
GRANT UPDATE ON `mercaboy`.`llx_nomina_turnos_exceso_semana` TO 'erp_node'@'127.0.0.1';
