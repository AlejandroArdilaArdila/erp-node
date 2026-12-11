-- =============================================================================
-- erp-node · Control de acceso (reemplaza custom/integrosac del ERP clásico).
-- Crea las tablas del módulo con el mismo esquema del ERP clásico (sql/install.sql,
-- install_schedules.sql, install_v4.sql y llx_iac_schedule_marcacion.sql), para que las dos
-- aplicaciones las compartan, y da a erp_node los permisos de escritura que usa.
--   llx_iac_whitelist            IPs y rangos autorizados.
--   llx_iac_log                  Registro de accesos (permitidos, bloqueados, cierres).
--   llx_iac_session              Sesiones con su hora de cierre por horario.
--   llx_iac_schedule_profile     Perfiles de horario.
--   llx_iac_schedule_segment     Franjas de cada perfil (día y horas).
--   llx_iac_schedule_marcacion   Marcaciones esperadas de cada franja (Control de tiempo).
--   llx_iac_user_schedule        Perfil (o franjas propias) de cada usuario.
--   llx_iac_user_segment         Franjas propias de un usuario.
--   llx_user.ip_bypass           1 = el usuario entra desde cualquier IP.
-- Nómina y Control de tiempo ya leen los perfiles de horario si estas tablas existen.
-- El control queda APAGADO: nadie se bloquea hasta encenderlo en Administración → Control de
-- acceso (constantes IAC_ENABLED e IAC_SCHEDULE_ENABLED, que este script no crea).
-- Aditivo e idempotente (se puede ejecutar dos veces).
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, ANTES de publicar
-- la versión de erp-node que lo usa. Revisado: 2026-12-11.
-- El usuario erp_node ya tiene UPDATE sobre llx_user e INSERT/DELETE sobre llx_const.
-- Reemplace `mercaboy` por la base del cliente en los GRANT del final.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `llx_iac_whitelist` (
    `rowid`          INT(11)      NOT NULL AUTO_INCREMENT,
    `ip_address`     VARCHAR(45)  NOT NULL COMMENT 'IPv4, IPv6 o rango CIDR',
    `label`          VARCHAR(255) DEFAULT NULL COMMENT 'Descripción de la máquina',
    `active`         TINYINT(1)   NOT NULL DEFAULT 1,
    `date_created`   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `fk_user_create` INT(11)      DEFAULT NULL,
    `date_modified`  DATETIME     DEFAULT NULL,
    `fk_user_modify` INT(11)      DEFAULT NULL,
    PRIMARY KEY (`rowid`),
    UNIQUE KEY `uk_ip` (`ip_address`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_iac_log` (
    `rowid`        INT(11)      NOT NULL AUTO_INCREMENT,
    `date_attempt` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `ip_address`   VARCHAR(45)  NOT NULL,
    `login`        VARCHAR(255) DEFAULT NULL,
    `result`       VARCHAR(20)  NOT NULL COMMENT 'ALLOWED, BLOCKED, BYPASS, WARNING, FORCED_LOGOUT',
    `block_reason` VARCHAR(30)  DEFAULT NULL COMMENT 'IP_BLOCKED, SCHEDULE_BLOCKED, SESSION_EXPIRED, ACCESS_REVOKED',
    `user_agent`   VARCHAR(500) DEFAULT NULL,
    PRIMARY KEY (`rowid`),
    KEY `idx_date` (`date_attempt`),
    KEY `idx_ip` (`ip_address`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Si la tabla ya existía de una instalación vieja del ERP clásico, sin block_reason.
SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_iac_log' AND column_name = 'block_reason') = 0,
  'ALTER TABLE llx_iac_log ADD COLUMN block_reason VARCHAR(30) DEFAULT NULL AFTER result', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

CREATE TABLE IF NOT EXISTS `llx_iac_session` (
    `rowid`      INT(11)      NOT NULL AUTO_INCREMENT,
    `fk_user`    INT(11)      NOT NULL,
    `session_id` VARCHAR(128) NOT NULL,
    `login_time` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `expires_at` DATETIME     DEFAULT NULL COMMENT 'Hora en que debe cerrarse la sesión',
    `warned_at`  DATETIME     DEFAULT NULL COMMENT 'Cuándo se envió el aviso',
    PRIMARY KEY (`rowid`),
    UNIQUE KEY `uk_session` (`session_id`),
    KEY `idx_user` (`fk_user`),
    KEY `idx_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_iac_schedule_profile` (
    `rowid`          INT(11)      NOT NULL AUTO_INCREMENT,
    `label`          VARCHAR(255) NOT NULL COMMENT 'Nombre del perfil, ej: Oficina',
    `description`    TEXT         DEFAULT NULL,
    `active`         TINYINT(1)   NOT NULL DEFAULT 1,
    `date_created`   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `fk_user_create` INT(11)      DEFAULT NULL,
    PRIMARY KEY (`rowid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_iac_schedule_segment` (
    `rowid`       INT(11)    NOT NULL AUTO_INCREMENT,
    `fk_profile`  INT(11)    NOT NULL,
    `day_of_week` TINYINT(1) NOT NULL COMMENT '0=Dom,1=Lun,2=Mar,3=Mie,4=Jue,5=Vie,6=Sab',
    `time_start`  TIME       NOT NULL COMMENT 'Hora inicio HH:MM:SS',
    `time_end`    TIME       NOT NULL COMMENT 'Hora fin HH:MM:SS (24:00:00 = hasta medianoche)',
    PRIMARY KEY (`rowid`),
    KEY `idx_profile_day` (`fk_profile`, `day_of_week`),
    KEY `idx_time_end` (`time_end`),
    CONSTRAINT `fk_segment_profile`
        FOREIGN KEY (`fk_profile`) REFERENCES `llx_iac_schedule_profile` (`rowid`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_iac_schedule_marcacion` (
    `rowid`                    INT(11)  NOT NULL AUTO_INCREMENT,
    `fk_segment`               INT(11)  NOT NULL COMMENT 'rowid de llx_iac_schedule_segment',
    `fk_tipo_marcacion`        INT(11)  NOT NULL COMMENT 'rowid de llx_integrostime_tipo_marcacion',
    `hora`                     TIME     DEFAULT NULL COMMENT 'Hora real de la marcación',
    `tolerancia_min`           SMALLINT DEFAULT NULL COMMENT 'Minutos de tolerancia para la alerta',
    `tolerancia_marcacion_min` SMALLINT DEFAULT NULL COMMENT 'Minutos antes de la hora en que se clasifica como este tipo',
    PRIMARY KEY (`rowid`),
    UNIQUE KEY `uk_marcacion_segment_tipo` (`fk_segment`, `fk_tipo_marcacion`),
    KEY `idx_marcacion_tipo` (`fk_tipo_marcacion`),
    CONSTRAINT `fk_marcacion_segment`
        FOREIGN KEY (`fk_segment`) REFERENCES `llx_iac_schedule_segment` (`rowid`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_iac_user_schedule` (
    `rowid`        INT(11)    NOT NULL AUTO_INCREMENT,
    `fk_user`      INT(11)    NOT NULL,
    `fk_profile`   INT(11)    DEFAULT NULL COMMENT 'NULL = usar franjas propias (llx_iac_user_segment)',
    `active`       TINYINT(1) NOT NULL DEFAULT 1,
    `date_created` DATETIME   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`rowid`),
    UNIQUE KEY `uk_user` (`fk_user`),
    CONSTRAINT `fk_us_user`    FOREIGN KEY (`fk_user`)    REFERENCES `llx_user` (`rowid`) ON DELETE CASCADE,
    CONSTRAINT `fk_us_profile` FOREIGN KEY (`fk_profile`) REFERENCES `llx_iac_schedule_profile` (`rowid`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `llx_iac_user_segment` (
    `rowid`       INT(11)    NOT NULL AUTO_INCREMENT,
    `fk_user`     INT(11)    NOT NULL,
    `day_of_week` TINYINT(1) NOT NULL,
    `time_start`  TIME       NOT NULL,
    `time_end`    TIME       NOT NULL,
    PRIMARY KEY (`rowid`),
    KEY `idx_user_day` (`fk_user`, `day_of_week`),
    KEY `idx_time_end` (`time_end`),
    CONSTRAINT `fk_useg_user` FOREIGN KEY (`fk_user`) REFERENCES `llx_user` (`rowid`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_user' AND column_name = 'ip_bypass') = 0,
  'ALTER TABLE llx_user ADD COLUMN ip_bypass TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''1 = puede acceder desde cualquier IP sin restricción''',
  'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Permisos de erp-node (producción corre como erp_node@127.0.0.1).
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_iac_whitelist` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_iac_log` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_iac_session` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_iac_schedule_profile` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_iac_schedule_segment` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_iac_schedule_marcacion` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_iac_user_schedule` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_iac_user_segment` TO 'erp_node'@'127.0.0.1';
