-- =============================================================================
-- erp-node · Módulo de correo (SMTP, Microsoft 365 Graph y Google Workspace).
-- Tablas propias del ERP (no existen en el ERP clásico):
--   llx_erp_correo_cuenta   Cuentas de envío. `config` es JSON; los secretos (clave SMTP,
--                           secreto de la aplicación de Microsoft, llave privada de Google) van
--                           cifrados con la clave de la instancia.
--   llx_erp_correo_uso      Desde qué cuenta sale cada tipo de documento (factura, egreso…).
--   llx_erp_correo_envio    Cola e historial de envíos (CO2): estado, intentos, error y adjuntos.
-- Aditivo e idempotente (se puede ejecutar dos veces).
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, ANTES de publicar
-- la versión de erp-node que lo usa. Revisado: 2026-12-11.
-- Reemplace `mercaboy` por la base del cliente en los GRANT del final.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `llx_erp_correo_cuenta` (
    `rowid`            INT(11)      NOT NULL AUTO_INCREMENT,
    `entity`           INT(11)      NOT NULL DEFAULT 1,
    `nombre`           VARCHAR(100) NOT NULL COMMENT 'Nombre para reconocerla: Facturación, Tesorería…',
    `proveedor`        VARCHAR(10)  NOT NULL COMMENT 'smtp, graph o google',
    `remitente`        VARCHAR(255) NOT NULL COMMENT 'Correo desde el que sale',
    `nombre_remitente` VARCHAR(255) DEFAULT NULL,
    `responder_a`      VARCHAR(255) DEFAULT NULL,
    `config`           TEXT         NOT NULL COMMENT 'JSON del proveedor; secretos cifrados',
    `por_defecto`      TINYINT(1)   NOT NULL DEFAULT 0,
    `activa`           TINYINT(1)   NOT NULL DEFAULT 1,
    `ultima_prueba`    DATETIME     DEFAULT NULL,
    `prueba_ok`        TINYINT(1)   DEFAULT NULL,
    `ultimo_error`     VARCHAR(500) DEFAULT NULL,
    `date_creation`    DATETIME     NOT NULL,
    `fk_user_creat`    INT(11)      DEFAULT NULL,
    `tms`              DATETIME     DEFAULT NULL,
    `fk_user_modif`    INT(11)      DEFAULT NULL,
    PRIMARY KEY (`rowid`),
    UNIQUE KEY `uk_erp_correo_cuenta_nombre` (`entity`, `nombre`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_erp_correo_uso` (
    `rowid`     INT(11)     NOT NULL AUTO_INCREMENT,
    `entity`    INT(11)     NOT NULL DEFAULT 1,
    `tipo`      VARCHAR(40) NOT NULL COMMENT 'Tipo de documento: factura, recibo_caja, egreso…',
    `fk_cuenta` INT(11)     NOT NULL,
    PRIMARY KEY (`rowid`),
    UNIQUE KEY `uk_erp_correo_uso_tipo` (`entity`, `tipo`),
    KEY `idx_erp_correo_uso_cuenta` (`fk_cuenta`),
    CONSTRAINT `fk_erp_correo_uso_cuenta` FOREIGN KEY (`fk_cuenta`)
        REFERENCES `llx_erp_correo_cuenta` (`rowid`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_erp_correo_envio` (
    `rowid`           INT(11)      NOT NULL AUTO_INCREMENT,
    `entity`          INT(11)      NOT NULL DEFAULT 1,
    `fk_cuenta`       INT(11)      DEFAULT NULL,
    `tipo`            VARCHAR(40)  NOT NULL,
    `fk_documento`    INT(11)      DEFAULT NULL,
    `ref_documento`   VARCHAR(60)  DEFAULT NULL,
    `remitente`       VARCHAR(255) NOT NULL,
    `para`            TEXT         NOT NULL,
    `cc`              TEXT         DEFAULT NULL,
    `cco`             TEXT         DEFAULT NULL,
    `asunto`          VARCHAR(255) NOT NULL,
    `cuerpo`          MEDIUMTEXT   NOT NULL,
    `adjuntos`        TEXT         DEFAULT NULL COMMENT 'JSON [{nombre, ruta, bytes, tipo}]',
    `estado`          VARCHAR(12)  NOT NULL DEFAULT 'pendiente' COMMENT 'pendiente, enviando, enviado, fallido, cancelado',
    `intentos`        INT(11)      NOT NULL DEFAULT 0,
    `proximo_intento` DATETIME     DEFAULT NULL,
    `ultimo_error`    VARCHAR(1000) DEFAULT NULL,
    `id_mensaje`      VARCHAR(255) DEFAULT NULL,
    `lote`            VARCHAR(40)  DEFAULT NULL COMMENT 'Envío masivo',
    `fk_user`         INT(11)      DEFAULT NULL,
    `date_creation`   DATETIME     NOT NULL,
    `date_envio`      DATETIME     DEFAULT NULL,
    PRIMARY KEY (`rowid`),
    KEY `idx_erp_correo_envio_cola` (`estado`, `proximo_intento`),
    KEY `idx_erp_correo_envio_doc` (`tipo`, `fk_documento`),
    KEY `idx_erp_correo_envio_lote` (`lote`),
    KEY `idx_erp_correo_envio_fecha` (`date_creation`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_erp_correo_cuenta` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_erp_correo_uso` TO 'erp_node'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON `mercaboy`.`llx_erp_correo_envio` TO 'erp_node'@'127.0.0.1';
