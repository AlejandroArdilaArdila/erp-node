-- =============================================================================
-- erp-node · Cola de trabajo posterior a la venta POS (outbox, H3)
--   Contabilidad (sp_pos_generar_asientos_contables) y JSON DIAN
--   (sp_pos_dian_sembrar_numeracion_local + sp_pos_dian_armar_json_factura_interna)
--   que la venta nativa (VENTA_POS_NATIVA=true) encola dentro de su transacción y
--   ejecuta después del COMMIT. Si fallan, ColaFacturasService las reintenta.
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de encender VENTA_POS_NATIVA. Revisado: 2026-11-30.
-- Ajustar el nombre de la base y el host de erp_node.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `llx_erp_tareas_factura` (
  `rowid`           BIGINT       NOT NULL AUTO_INCREMENT,
  `fk_facture`      INT          NOT NULL,
  `tipo`            VARCHAR(16)  NOT NULL COMMENT 'asientos | json_dian',
  `estado`          TINYINT      NOT NULL DEFAULT 0 COMMENT '0 pendiente, 1 hecha, 2 fallida (revisar)',
  `intentos`        INT          NOT NULL DEFAULT 0,
  `datos`           JSON         NULL COMMENT 'parámetros de la venta para repetir la tarea',
  `proximo_intento` DATETIME     NOT NULL,
  `ultimo_error`    VARCHAR(1000) NULL,
  `datec`           DATETIME     NOT NULL,
  `tms`             TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`rowid`),
  UNIQUE KEY `uk_erp_tareas_factura` (`fk_facture`, `tipo`),
  KEY `idx_erp_tareas_factura_pendientes` (`estado`, `proximo_intento`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

GRANT SELECT, INSERT, UPDATE ON `mercaboy_erp_24`.`llx_erp_tareas_factura` TO 'erp_node'@'192.168.254.212';

-- Consultas útiles:
--   Pendientes y fallidas:
--     SELECT tipo, estado, COUNT(*) FROM llx_erp_tareas_factura WHERE estado <> 1 GROUP BY tipo, estado;
--   Reintentar ya las fallidas (p. ej. después de corregir la configuración contable):
--     UPDATE llx_erp_tareas_factura SET estado = 0, intentos = 0, proximo_intento = NOW() WHERE estado = 2;
