-- Notas crédito de venta desde la ficha de la factura (erp-node, Ventas › Factura › Nota crédito).
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- Las tablas que escribe la nota (factura, líneas, inventario, asiento, pagos del cruce y su
-- vínculo, resoluciones DIAN) ya tienen permiso: las usa la nota crédito del POS. Faltan las
-- funciones con las que se arma el JSON de la DIAN de la nota (y de la venta nativa del POS):
-- sin EXECUTE la nota se guarda pero no queda lista para enviarse.
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_dian_line_ht_from_ttc` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_detalle_linea` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_texto_plano` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_tva_valida` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
