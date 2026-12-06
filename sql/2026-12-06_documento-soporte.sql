-- ===================================================================
-- Permisos de erp-node para el documento soporte (cuenta de cobro) y su nota de ajuste:
-- armar el JSON DIAN en TypeScript (libs/domain/src/facturacion/documento-soporte-json.ts).
--
-- Antes lo hacían sp_pos_dian_armar_json_cuenta_cobro_interna y
-- sp_pos_dian_armar_json_nc_cuenta_cobro_interna con los permisos de su creador.
-- Repite a propósito los permisos de 2026-11-30_json-dian-factura.sql que usa (registro de
-- depuración y funciones), porque ese script solo se aplica con la venta POS nativa. Un GRANT
-- repetido no hace daño.
--
-- Cambiar `mercaboy` y el host de erp_node en cada cliente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

-- Transacción DIAN del documento (JSON, CUDS, QR).
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facturacione_config_cuenta_cobro_transaccion_dian` TO 'erp_node'@'127.0.0.1';
-- Consecutivo usado de cada resolución.
GRANT INSERT, UPDATE ON `mercaboy`.`llx_facturacione_resolucion_cuenta_cobro_dian` TO 'erp_node'@'127.0.0.1';
-- Registro de depuración (sin secretos).
GRANT INSERT ON `mercaboy`.`llx_facturacione_dian_debug_log` TO 'erp_node'@'127.0.0.1';
-- Funciones puras que el SQL de erp-node sigue llamando.
GRANT EXECUTE ON FUNCTION `mercaboy`.`getDVCompat` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_tax_simple` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_tax_complex` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_doc_tax_wrap` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dian_doc_tax_single_obj` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_dolibarr_decrypt` TO 'erp_node'@'127.0.0.1';
-- Nombre del país en español (proveedores del exterior).
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pais_nombre_es` TO 'erp_node'@'127.0.0.1';

-- Repetir con 'erp_node'@'localhost' si existe ese usuario.
