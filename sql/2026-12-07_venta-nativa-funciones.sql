-- Venta nativa del POS: EXECUTE que falta sobre dos funciones que su SQL sigue llamando.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente. Para otra empresa, cambiar `mercaboy` y, si aplica, el host de erp_node.
--
-- sql/2026-11-30_venta-nativa-permisos.sql ya las concedía, pero el 2026-12-07 `erp_node` no las
-- tiene: las rutinas de mercaboy figuran creadas el 2026-12-02 02:46, y MySQL quita el EXECUTE de
-- una rutina cuando se borra y se vuelve a crear. Sin ellas la venta nativa falla al descontar
-- stock (fn_pos_stock_cant), la nota crédito del POS al devolverlo (las dos) y
-- sql/diagnostico/verificar-ventas-nativas.mts no corre.
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_stock_cant` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_resolver_bodega` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
