-- =============================================================================
-- erp-node · Cola de envío a la DIAN (docs/envio-dian.md, etapa 3)
--
-- Los documentos por enviar siguen siendo los de Dolibarr: transacciones DIAN con
-- estado < 0. Esta tabla solo lleva el control de los reintentos de cada uno
-- (cuántos van, cuándo toca el siguiente, el último error); no se crea fila hasta
-- el primer intento. Las tablas de Dolibarr no se modifican.
--
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, junto
-- con sql/2026-11-30_envio-dian.sql y ANTES de encender DIAN_ENVIO_COLA.
-- Ajustar el nombre de la base y el host de erp_node. Revisado: 2026-11-30.
--
-- AL ENCENDER LA COLA: apagar la tarea programada de Dolibarr que corre
-- scripts/dian/enviarFacturasDian.php para ese cliente (crontab). Si los dos corren a
-- la vez pueden enviar el mismo documento dos veces (la DIAN responde la regla 90 y
-- se maneja, pero queda un rechazo en el log).
-- =============================================================================

CREATE TABLE IF NOT EXISTS `llx_erp_envio_dian` (
  `rowid`            BIGINT        NOT NULL AUTO_INCREMENT,
  `tabla`            VARCHAR(64)   NOT NULL COMMENT 'tabla de la transacción DIAN',
  `fk_transaccion`   INT           NOT NULL COMMENT 'rowid en esa tabla',
  `fk_factura`       INT           NOT NULL,
  `estado`           TINYINT       NOT NULL DEFAULT 0 COMMENT '0 reintentar, 1 terminado, 2 fallido (revisar)',
  `intentos`         INT           NOT NULL DEFAULT 0,
  `proximo_intento`  DATETIME      NOT NULL,
  `ultimo_resultado` VARCHAR(64)   NULL,
  `ultimo_error`     VARCHAR(1000) NULL,
  `datec`            DATETIME      NOT NULL,
  `tms`              TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`rowid`),
  UNIQUE KEY `uk_erp_envio_dian` (`tabla`, `fk_transaccion`),
  KEY `idx_erp_envio_dian_estado` (`estado`, `proximo_intento`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

GRANT SELECT, INSERT, UPDATE ON `mercaboy`.`llx_erp_envio_dian` TO 'erp_node'@'127.0.0.1';

-- Consultas útiles:
--   Estado de la cola:
--     SELECT estado, ultimo_resultado, COUNT(*) FROM llx_erp_envio_dian GROUP BY estado, ultimo_resultado;
--   Fallidos (no se reintentan solos; revisar ultimo_error):
--     SELECT tabla, fk_transaccion, fk_factura, intentos, ultimo_resultado, ultimo_error FROM llx_erp_envio_dian WHERE estado = 2;
--   Reintentar ya los fallidos (p. ej. después de corregir la configuración del facturador):
--     UPDATE llx_erp_envio_dian SET estado = 0, intentos = 0, proximo_intento = NOW() WHERE estado = 2;
