-- =============================================================================
-- erp-node · DIAN y factura pública: objetos de las migraciones de apipos que
-- no se aplicaron en mercaboy (2026_08_19_142559_add_validado_to_transaccion_dian_tables
-- y 2026_11_08_010000_create_integros_facture_link_and_envio_tables). Aditivo.
-- Ejecutar con un usuario ADMINISTRADOR de MySQL, en la base de CADA cliente. Revisado: 2026-11-29.
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_facturacione_config_factura_transaccion_dian' AND column_name = 'validado') = 0,
  'ALTER TABLE llx_facturacione_config_factura_transaccion_dian ADD COLUMN validado INT NULL DEFAULT NULL', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
    AND table_name = 'llx_facturacione_config_factura_pos_transaccion_dian' AND column_name = 'validado') = 0,
  'ALTER TABLE llx_facturacione_config_factura_pos_transaccion_dian ADD COLUMN validado INT NULL DEFAULT NULL', 'DO 0');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

CREATE TABLE IF NOT EXISTS llx_integros_facture_link (
  rowid INT NOT NULL AUTO_INCREMENT,
  fk_facture INT NOT NULL,
  token VARCHAR(64) NOT NULL,
  date_creation DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ultimo_acceso DATETIME DEFAULT NULL,
  accesos INT NOT NULL DEFAULT 0,
  PRIMARY KEY (rowid),
  UNIQUE KEY uk_integros_facture_link_token (token),
  UNIQUE KEY uk_integros_facture_link_facture (fk_facture)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS llx_integros_facture_envio (
  rowid INT NOT NULL AUTO_INCREMENT,
  fk_facture INT NOT NULL,
  canal VARCHAR(20) NOT NULL,
  destino VARCHAR(255) NOT NULL,
  fk_user INT DEFAULT NULL,
  fk_soc INT DEFAULT NULL,
  success TINYINT NOT NULL DEFAULT 0,
  error VARCHAR(500) DEFAULT NULL,
  url VARCHAR(255) DEFAULT NULL,
  date_creation DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (rowid),
  INDEX idx_integros_facture_envio_facture (fk_facture),
  INDEX idx_integros_facture_envio_fecha (date_creation)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Permisos de erp-node (actualizarTransaccion, validarDescripciones, link público y envíos)
GRANT UPDATE         ON `mercaboy`.`llx_facturacione_config_factura_transaccion_dian`     TO 'erp_node'@'127.0.0.1';
GRANT UPDATE         ON `mercaboy`.`llx_facturacione_config_factura_pos_transaccion_dian` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_dian_armar_json_factura` TO 'erp_node'@'127.0.0.1';
GRANT EXECUTE ON PROCEDURE `mercaboy`.`sp_pos_dian_armar_json_nc`      TO 'erp_node'@'127.0.0.1';
GRANT INSERT, UPDATE ON `mercaboy`.`llx_integros_facture_link`  TO 'erp_node'@'127.0.0.1';
GRANT INSERT         ON `mercaboy`.`llx_integros_facture_envio` TO 'erp_node'@'127.0.0.1';
-- (Repetir los GRANT para 'erp_node'@'localhost' si se usa socket.)
