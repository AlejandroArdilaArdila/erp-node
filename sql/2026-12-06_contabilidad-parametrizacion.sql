-- Parametrización contable desde erp-node (tanda autónoma del 2026-12-06).
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy`
-- y, si aplica, el host de erp_node.
--
-- Información tributaria (Configuración › Información tributaria): UVT, salario mínimo,
-- actividades económicas (CIIU), actividades ICA, conceptos de retención y ReteICA por ciudad.
-- La periodicidad usa llx_const y la auditoría llx_integros_auditoria_cambios (ya tienen permiso).

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_c_uvt` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_c_salario_minimo_legal_vigente` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_c_codigos_ciiu` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_c_actividad_economica_ica` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_retenciones_conf` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_c_reteica_ciudad` TO 'erp_node'@'127.0.0.1';

-- Plan de cuentas (Configuración › Plan de cuentas): crear, editar, inactivar y eliminar cuentas.
-- La auditoría (módulo puc) usa llx_integros_auditoria_cambios (ya tiene permiso).
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_cuentas_contables` TO 'erp_node'@'127.0.0.1';

-- Plantillas contables (Configuración › Plantillas contables): plantillas, sus líneas y su historial.
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_plantillas_contables` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_plantillas_contables_cuentas` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_integros_plantillas_historial` TO 'erp_node'@'127.0.0.1';

-- Notas contables (Contabilidad › Notas contables): borradores, validar, modificar, anular y clonar.
-- El asiento usa llx_integros_accounting_bookkeeping y anular libera llx_stock_mouvement_extrafields
-- (ya tienen permiso).
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_notas_contables` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_integros_nota_contable_movimientos` TO 'erp_node'@'127.0.0.1';

-- Retenciones que me practicaron (Contabilidad › Retenciones que me practicaron): certificados de
-- los agentes retenedores y el estado manual de la conciliación. Los soportes van en
-- documents/integros/retenciones_certificados/<id> con su índice en llx_ecm_files (ya tiene
-- permiso); la consolidación y las solicitudes solo se leen.
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_ret_certificado` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_integros_ret_conciliacion_estado` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
