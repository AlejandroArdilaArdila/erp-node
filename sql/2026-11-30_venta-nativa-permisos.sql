-- ===================================================================
-- Permisos de erp-node para la venta POS nativa y la nota crédito en TypeScript
-- (docs/venta-pos-nativa.md, etapas 1 a 15).
--
-- Antes escribían los procedimientos (sp_pos_crear_ticket_v1, sp_pos_nota_credito_crear…)
-- con los permisos de su creador (SQL SECURITY DEFINER). Ahora erp-node escribe estas tablas
-- directamente. Lista sacada del código (INSERT / UPDATE / DELETE de venta-pos-*.ts).
-- Las pruebas de referencia corren con permisos totales sobre las copias, así que no lo
-- detectaban: sin este script, encender VENTA_POS_NATIVA falla al crear la factura.
--
-- Aplicar ANTES de encender VENTA_POS_NATIVA, en la base de cada cliente, junto con:
--   sql/2026-11-30_cola-facturas.sql, sql/2026-11-30_consecutivos.sql,
--   sql/2026-11-30_json-dian-factura.sql y sql/2026-11-30_asientos-venta.sql.
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente: repetir los ya concedidos
-- no cambia nada.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

-- Documento y líneas
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facture` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facture_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturedet` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_facturedet_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_pos_facture` TO 'erp_node'@'127.0.0.1';

-- Pagos y cupones
GRANT INSERT ON `mercaboy`.`llx_paiement` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_paiement_facture` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_societe_remise_except` TO 'erp_node'@'127.0.0.1';

-- Stock
GRANT INSERT, UPDATE ON `mercaboy`.`llx_product_stock` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_stock_mouvement` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_product` TO 'erp_node'@'127.0.0.1';

-- Eventos, domicilios, coordenadas, puntos, crédito del cliente
GRANT INSERT, UPDATE ON `mercaboy`.`llx_actioncomm` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_actioncomm_resources` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_domicilios` TO 'erp_node'@'127.0.0.1';
-- Solo si la tabla existe (en mercaboy no existe: la venta solo la usa con la app de pedidos y coordenadas):
-- GRANT INSERT ON `mercaboy`.`llx_coordenadas_usuario` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_pos_puntos_fidelizacion` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_pos_puntos_fidelizacion_detalle` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_societe_extrafields` TO 'erp_node'@'127.0.0.1';

-- Borrado de cotizaciones (etapa 13)
GRANT UPDATE ON `mercaboy`.`llx_integros_remision` TO 'erp_node'@'127.0.0.1';
GRANT DELETE ON `mercaboy`.`llx_element_element` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_commandedet_extrafields` TO 'erp_node'@'127.0.0.1';

-- Entradas/salidas de caja y su recibo de caja / comprobante de egreso (etapa 14).
-- llx_integros_accounting_bookkeeping (INSERT, DELETE) y CREATE TEMPORARY TABLES vienen en
-- sql/2026-11-30_asientos-venta.sql.
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_pos_entrada_salidas` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_recibo_caja` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_recibo_caja_movimientos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_comprobantes_egresos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_comprobantes_egresos_movimientos` TO 'erp_node'@'127.0.0.1';

-- Recibo de caja del POS (etapa 15): además de lo anterior, sus métodos, facturas abonadas y
-- los pagos a facturas (llx_paiement.fk_bank se actualiza; llx_facture y llx_societe_extrafields
-- ya tienen UPDATE arriba).
GRANT INSERT ON `mercaboy`.`llx_integros_recibo_caja_metodos_pago` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_recibo_caja_detail` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_paiement` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_bank` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_paiement_rel` TO 'erp_node'@'127.0.0.1';

-- Funciones puras que el SQL de la nota crédito sigue llamando
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_resolver_bodega` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON FUNCTION `mercaboy`.`fn_pos_stock_cant` TO 'erp_node'@'127.0.0.1';

-- Repetir con 'erp_node'@'localhost' si existe ese usuario.
