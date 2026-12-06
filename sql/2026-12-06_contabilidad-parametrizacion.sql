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

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
