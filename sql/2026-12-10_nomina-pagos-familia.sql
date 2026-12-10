-- Nómina (rama feat/nomina de Yeison, mezclada el 2026-12-10):
--  - Orquestador de pagos (web/nomina/pagos): "cesantías al fondo" marca la cesantía pagada
--    (UPDATE llx_cesantias SET fk_egreso). El anticipo de vacaciones usa llx_vacaciones y
--    llx_nomina_vacaciones_pagos, que ya tienen permiso (2026-12-08_nomina-escrituras.sql).
--  - Familia del empleado (web/nomina/familia): llx_nomina_empleado_familia. Esa tabla la crea
--    Dolibarr al actualizar el módulo de nómina; sin ella las rutas responden 503. El GRANT de esa
--    tabla falla si todavía no existe: correrlo después de actualizar el módulo.
-- Correrlo en la base de mercaboy, con un usuario que pueda dar permisos.

GRANT UPDATE ON `mercaboy`.`llx_cesantias` TO 'erp_node'@'127.0.0.1';

-- Después de que exista la tabla de familia:
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_nomina_empleado_familia` TO 'erp_node'@'127.0.0.1';
