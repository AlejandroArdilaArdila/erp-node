-- Bodega (EWM) EW2a: recepciones (ubicar la mercancía de las facturas de compra en los racks).
-- erp-node crea y suma posiciones (llx_ewm_product_ubicacion), deja el movimiento de recepción
-- (llx_ewm_producto_movimiento) y marca lo ubicado de cada línea (llx_ewm_bodega_inicial).
-- Lo corre el usuario en producción, antes de publicar.

GRANT INSERT, UPDATE ON `mercaboy`.`llx_ewm_product_ubicacion` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_ewm_producto_movimiento` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_ewm_bodega_inicial` TO 'erp_node'@'127.0.0.1';
