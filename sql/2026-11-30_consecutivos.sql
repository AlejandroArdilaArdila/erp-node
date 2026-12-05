-- =============================================================================
-- erp-node · Consecutivo por prefijo de resolución (H1)
--   La venta POS nativa (VENTA_POS_NATIVA=true) toma el número de la factura de
--   esta fila (SELECT … FOR UPDATE al final de la transacción) en vez de recorrer
--   llx_facture en cada venta. El número siempre crece: no se rellenan huecos
--   (decisión del equipo, 2026-11-30). Si la fila no existe, erp-node la crea con
--   el mayor número ya emitido con ese prefijo.
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente,
-- ANTES de encender VENTA_POS_NATIVA. Revisado: 2026-11-30.
-- Ajustar el nombre de la base y el host de erp_node.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `llx_erp_consecutivos` (
  `prefijo` VARCHAR(10)     NOT NULL COMMENT 'prefijo de la resolución (MBOY, VBOY…)',
  `ultimo`  BIGINT UNSIGNED NOT NULL COMMENT 'último número asignado con ese prefijo',
  `tms`     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`prefijo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

GRANT SELECT, INSERT, UPDATE ON `mercaboy_erp_24`.`llx_erp_consecutivos` TO 'erp_node'@'192.168.254.212';

-- Consulta útil:
--   SELECT prefijo, ultimo, tms FROM llx_erp_consecutivos;
