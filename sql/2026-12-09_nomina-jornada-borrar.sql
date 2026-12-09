-- Nómina en la web, jornada del empleado (T8b): eliminar una franja y reiniciar la jornada borran
-- filas de llx_nomina_jornada_segmento. 2026-12-08_nomina-escrituras.sql solo concedió INSERT y
-- UPDATE sobre esa tabla. Aditivo; lo corre el usuario con un usuario administrador de MySQL.
GRANT DELETE ON `mercaboy`.`llx_nomina_jornada_segmento` TO 'erp_node'@'127.0.0.1';
