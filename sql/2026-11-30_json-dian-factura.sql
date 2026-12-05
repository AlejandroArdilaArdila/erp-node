-- ===================================================================
-- Permisos de erp-node para armar el JSON DIAN de la factura en TypeScript
-- (venta POS nativa, etapa 9: docs/venta-pos-nativa.md).
--
-- Antes lo hacía sp_pos_dian_armar_json_factura_interna, que escribía con los
-- permisos de su creador (SQL SECURITY DEFINER). Ahora erp-node escribe las
-- tablas y llama a las funciones puras que siguen en la base.
--
-- Aplicar junto con la venta nativa (VENTA_POS_NATIVA=true), en la base de cada
-- cliente. Cambiar `mercaboy` y el host de erp_node.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

-- Transacciones DIAN (UPDATE ya estaba concedido para pdfDian / envío).
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facturacione_config_factura_transaccion_dian` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facturacione_config_factura_pos_transaccion_dian` TO 'erp_node'@'127.0.0.1';
-- Consecutivo usado de cada resolución.
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facturacione_resolucion_factura_dian` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facturacione_resolucion_factura_pos_dian` TO 'erp_node'@'127.0.0.1';
-- Registro de depuración (sin secretos, S24).
GRANT INSERT ON `mercaboy`.`llx_facturacione_dian_debug_log` TO 'erp_node'@'127.0.0.1';

-- Funciones puras que el SQL de erp-node sigue llamando (se portan en una etapa siguiente).
GRANT EXECUTE ON FUNCTION `mercaboy`.`getDVCompat` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_dian_line_ht_from_ttc` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_tva_valida` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_tax_simple` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_tax_complex` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_detalle_linea` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_texto_plano` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_doc_tax_wrap` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_doc_tax_single_obj` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dolibarr_decrypt` TO 'erp_node'@'127.0.0.1';

-- Repetir con 'erp_node'@'localhost' si existe ese usuario.
