-- ===================================================================
-- Permisos de erp-node para los asientos contables de la venta en TypeScript
-- (venta POS nativa, etapa 10: docs/venta-pos-nativa.md).
--
-- Antes los generaba sp_pos_generar_asientos_contables con los permisos de su
-- creador. Ahora erp-node escribe el libro y usa tablas temporales de trabajo
-- (tmp_asiento, tmp_lineas_plantilla, tmp_ret_lineas), como el procedimiento.
--
-- Aplicar junto con la venta nativa (VENTA_POS_NATIVA=true) y con
-- sql/2026-11-30_json-dian-factura.sql, en la base de cada cliente.
-- Cambiar `mercaboy` y el host de erp_node.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, DELETE ON `mercaboy`.`llx_integros_accounting_bookkeeping` TO 'erp_node'@'127.0.0.1';
GRANT CREATE TEMPORARY TABLES ON `mercaboy`.* TO 'erp_node'@'127.0.0.1';
-- Ya concedidos antes: INSERT y UPDATE en llx_facture_extrafields (autorretenciones y error_contable).

-- Repetir con 'erp_node'@'localhost' si existe ese usuario.
