-- =============================================================================
-- erp-node · Generador de informes (reemplaza custom/informes/consulta_dinamica.php).
--   llx_informes_cd_ia_cache   Caché de respuestas de la Consulta Inteligente (IA): el mismo
--                              pedido (normalizado) devuelve el SQL ya validado sin volver a
--                              llamar al proveedor. custom/informes la usa si existe
--                              (iaCacheLookup / iaCacheGuardar) pero su módulo nunca la crea:
--                              al crearla, la caché también empieza a funcionar en Dolibarr.
-- Columnas tomadas de las consultas de consulta_dinamica_ajax.php; prompt_hash es UNIQUE
-- porque iaCacheGuardar usa ON DUPLICATE KEY UPDATE sobre él.
-- Además, los permisos de escritura de erp_node sobre las tablas que cambia el generador
-- (consultas guardadas, diccionario, carpetas del menú y su entrada en llx_menu, historial,
-- reglas, ejemplos y relaciones de la IA, tipos e historial del Reporte IA).
-- Aditivo e idempotente (se puede ejecutar dos veces).
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente, ANTES de publicar
-- la versión de erp-node que lo usa. Revisado: 2026-12-11.
-- Reemplace `mercaboy` por la base del cliente en los GRANT del final.
-- =============================================================================

CREATE TABLE IF NOT EXISTS `llx_informes_cd_ia_cache` (
    `rowid`          INT          NOT NULL AUTO_INCREMENT,
    `prompt_hash`    CHAR(40)     NOT NULL COMMENT 'sha1 del pedido normalizado',
    `prompt_norm`    MEDIUMTEXT   NOT NULL COMMENT 'Pedido en minúsculas, sin signos ni espacios repetidos',
    `sql_generado`   LONGTEXT     NOT NULL,
    `explicacion`    MEDIUMTEXT   DEFAULT NULL,
    `modelo`         VARCHAR(100) DEFAULT NULL,
    `hits`           INT          NOT NULL DEFAULT 0,
    `last_used`      DATETIME     DEFAULT NULL,
    `fk_user_creat`  INT          DEFAULT NULL,
    `date_creation`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `tms`            TIMESTAMP    NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`rowid`),
    UNIQUE KEY `uk_prompt_hash` (`prompt_hash`),
    KEY `idx_last_used` (`last_used`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_cd_consulta` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_dic_tabla` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_dic_campo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_menu_grupo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_menu` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_informes_cd_ia_historial` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_cd_ia_reglas` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_cd_ia_ejemplos` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_cd_ia_relaciones` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_cd_ia_cache` TO 'erp_node'@'127.0.0.1';
-- Reporte IA: tipos de análisis (compartidos con el Dashboard) e historial de reportes.
GRANT INSERT, UPDATE, DELETE ON `mercaboy`.`llx_informes_dashboard_reporte_tipo` TO 'erp_node'@'127.0.0.1';
GRANT INSERT, DELETE ON `mercaboy`.`llx_informes_cd_reporte_pdf` TO 'erp_node'@'127.0.0.1';
