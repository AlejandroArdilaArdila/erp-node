-- Pago a entidades desde Provisiones en erp-node (Nómina › Provisiones › Por pagar a entidades):
-- pagar a la EPS, AFP, ARL, caja o al tercero de una libranza lo que le debe la nómina del mes, y
-- anular ese pago.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- El egreso (encabezado, medios, líneas, asiento, banco y auditoría) ya tiene sus permisos: los usa
-- el egreso libre (sql/2026-12-05_egresos-proveedor.sql y 2026-12-05_egresos-proveedor-anular.sql).
-- Anular no toca esta tabla: lo pagado deja de contar cuando el egreso queda anulado.
GRANT INSERT ON `mercaboy`.`llx_nomina_provisiones_pagos` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
