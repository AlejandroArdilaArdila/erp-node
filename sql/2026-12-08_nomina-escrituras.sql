-- Nómina en la aplicación web (API de las etapas 1, 2 y 4, mezclada de feat/nomina el 2026-12-08).
-- Escrituras que hace erp-node en las tablas de nómina, con los mismos datos que custom/nomina de
-- Dolibarr: perfil y cuentas del empleado, configuración y valores anuales, conceptos y catálogos de
-- retención, liquidación y sus detalles, novedades, vacaciones, primas, cesantías, provisiones,
-- jornada, turnos y aprobación de horas extra.
-- Lo aplica una persona en la base de mercaboy (erp-node nunca hace GRANT desde el código).
-- Es idempotente: se puede correr de nuevo sin efecto. Para otra empresa, cambiar `mercaboy` y, si
-- aplica, el host de erp_node.
--
-- Ya tenían permiso: llx_user, llx_user_extrafields, llx_const, llx_actioncomm,
-- llx_actioncomm_resources e llx_integros_auditoria_cambios.
-- No existen en mercaboy (el código revisa antes de tocarlas): llx_bonificaciones,
-- llx_importsoluciones_facturas_nomina e llx_nomina_base_cotizacion. En un cliente que las tenga,
-- agregar: INSERT, DELETE en las dos primeras e INSERT en la última.
--
-- Con estos permisos erp-node puede encender NOMINA_WEB=true en tenants/mercaboy.env.
GRANT INSERT, UPDATE ON `mercaboy`.`llx_c_bonos_recurrentes` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_c_deducciones_recurrentes` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_c_ingresos_no_constitutivos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_c_ingresos_no_constitutivos_semestrales` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_c_nomina_config_contable` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_c_nomina_config_contable_ss` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_c_nomina_configuracion` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_c_nomina_configuracion_seguridad_social` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_c_rentas_exentas` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_c_rentas_exentas_semestrales` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_c_retencion_debito` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_c_retencion_salarios_semestrales` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_cesantias` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_deducciones` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_deducciones_nomina` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_devengos_nomina` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_horas_extras` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_inasistencias` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_incapacidades` TO 'erp_node'@'127.0.0.1';
GRANT UPDATE ON `mercaboy`.`llx_integrostime_horas_extra` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_libranzas` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_libranzas_pagos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_licencias` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_liquidaciones_totales` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_nomina_jornada` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_nomina_jornada_segmento` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_nomina_liquidacion_conceptos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_nomina_liquidacion_historial` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_nomina_liquidacion_horas_dia` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_nomina_liquidador` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_nomina_liquidador_historial_campos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_nomina_operaciones` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_nomina_turnos_asignacion` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_nomina_turnos_asignacion_log` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_nomina_turnos_exceso_semana` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_nomina_turnos_periodo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_nomina_turnos_tipo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_nomina_vacaciones_pagos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_prima` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_provisiones_empleador` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_provisiones_empleador_hist` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_retenciones` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_retenciones_no_constitutivos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_retenciones_renta_trabajo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_retenciones_rentas_exentas` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_retenciones_semestrales` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_user_bonus` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_user_deductions` TO 'erp_node'@'127.0.0.1';
GRANT INSERT ON `mercaboy`.`llx_user_historial` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_user_rib` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_user_rib_extrafields` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_vacaciones` TO 'erp_node'@'127.0.0.1';

-- Verificación
SHOW GRANTS FOR 'erp_node'@'127.0.0.1';
