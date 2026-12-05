-- ===================================================================
-- Permisos de erp-node para Configuración › Bloqueos de periodos, etapa 2 (operación)
-- (/api/web/contabilidad/bloqueos…; mismas escrituras que periodo_bloqueo_gestion.lib.php de
-- integros, más los trabajos periódicos de TrabajosBloqueosService):
--  - llx_integros_periodo_bloqueo: crear, programar, reabrir, rebloquear, cancelar, verificar y la
--    revisión guardada (INSERT, UPDATE).
--  - llx_integros_periodo_bloqueo_grupo: grupos de un bloqueo nuevo (INSERT).
--  - llx_integros_periodo_bloqueo_rango: rangos que leen los controles del libro; reabrir los
--    borra (INSERT, DELETE).
--  - llx_integros_periodo_bloqueo_foto, _foto_saldo, _foto_doc: la foto del periodo (INSERT, y
--    UPDATE de los totales de la foto).
--  - Lecturas (SELECT) para la foto y la revisión del cierre: libro contable, facturas de venta y
--    compra con sus extrafields, terceros, usuarios, existencias y movimientos de inventario,
--    productos, bodegas, notas contables y el listado de la DIAN. Si erp_node ya tiene SELECT
--    sobre toda la base, sobran.
--
-- Cambiar `mercaboy` y el host de erp_node. GRANT es idempotente.
-- PROPUESTA: revisar y ejecutar a mano. erp-node nunca hace GRANT/ALTER desde código.
-- ===================================================================

GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_periodo_bloqueo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_periodo_bloqueo_grupo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_integros_periodo_bloqueo_rango` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_periodo_bloqueo_foto` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_periodo_bloqueo_foto_saldo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_periodo_bloqueo_foto_doc` TO 'erp_node'@'127.0.0.1';

GRANT SELECT ON `mercaboy`.`llx_integros_accounting_bookkeeping` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_integros_notas_contables` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_integros_radian_documento` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_facture` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_facture_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_facture_fourn` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_facture_fourn_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_societe` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_user` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_product` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_product_stock` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_stock_mouvement` TO 'erp_node'@'127.0.0.1';
GRANT SELECT ON `mercaboy`.`llx_entrepot` TO 'erp_node'@'127.0.0.1';
