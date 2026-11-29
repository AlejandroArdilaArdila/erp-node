-- =============================================================================
-- Limpieza de las facturas de las pruebas de carga (ref_local 'CARGA-…')
--
-- Las pruebas de carga de la venta POS (sql/diagnostico/carga-venta-*.mjs) crean
-- facturas reales. Este script las borra con todo lo que la venta dejó, y
-- devuelve el stock que descontaron:
--
--   llx_facture (+ extrafields), llx_facturedet (+ extrafields),
--   llx_paiement_facture, llx_paiement (solo los pagos exclusivos de estas
--   facturas) y su llx_bank / llx_bank_url, llx_stock_mouvement (el stock se
--   devuelve a llx_product_stock y se recalcula llx_product.stock),
--   llx_integros_accounting_bookkeeping (asientos customer_invoice),
--   transacciones y logs DIAN, llx_actioncomm (+ resources).
--
-- (Una tabla temporal no puede aparecer dos veces en la misma sentencia de
-- MySQL: por eso cada consulta la usa una sola vez.)
--
-- Se NIEGA a borrar (y no cambia nada) si alguna factura tiene algo que este
-- script no sabe deshacer: notas crédito, puntos de fidelización, descuentos,
-- abonos de recibos de caja, domicilios, remisiones, categorías, reservas de
-- lotes, o un pago compartido con una factura que no es de prueba. Si un asiento
-- está en un período contable cerrado, el trigger de Integros lo impide y se
-- deshace todo.
--
-- Uso (usuario administrador de MySQL, en la base del cliente, CON RESPALDO):
--
--   mysql BASE < sql/2026-11-29_limpiar-facturas-carga.sql
--       → solo informe (modo por defecto, no cambia nada)
--   Para aplicar: cambiar el 0 por 1 en el CALL del final y volver a correrlo.
--
-- Los números de factura que usaron las pruebas (resolución MBOY) quedan como
-- huecos en la numeración: el siguiente número sigue siendo MAX()+1 de las que
-- quedan, así que no se reutiliza ninguno.
-- =============================================================================

DELIMITER $$

DROP PROCEDURE IF EXISTS tmp_limpiar_facturas_carga$$

CREATE PROCEDURE tmp_limpiar_facturas_carga(IN p_prefijo VARCHAR(30), IN p_aplicar TINYINT)
proc: BEGIN
    DECLARE v_problemas TEXT DEFAULT '';
    DECLARE v_n INT;
    DECLARE v_stock_sin_fila INT;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_prefijo IS NULL OR CHAR_LENGTH(p_prefijo) < 4 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Prefijo de ref_local demasiado corto: se negaría a borrar ventas reales.';
    END IF;

    DROP TEMPORARY TABLE IF EXISTS tmp_lc_facturas, tmp_lc_pagos, tmp_lc_bancos, tmp_lc_stock,
        tmp_lc_eventos, tmp_lc_resumen;

    CREATE TEMPORARY TABLE tmp_lc_facturas (id INT PRIMARY KEY)
        SELECT e.fk_object AS id
          FROM llx_facture_extrafields e
          JOIN llx_facture f ON f.rowid = e.fk_object
         WHERE e.ref_local LIKE CONCAT(p_prefijo, '%') COLLATE utf8mb4_general_ci;

    CREATE TEMPORARY TABLE tmp_lc_pagos (id INT PRIMARY KEY)
        SELECT DISTINCT fk_paiement AS id FROM llx_paiement_facture
         WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);

    CREATE TEMPORARY TABLE tmp_lc_bancos (id INT PRIMARY KEY)
        SELECT DISTINCT fk_bank AS id FROM llx_paiement
         WHERE rowid IN (SELECT id FROM tmp_lc_pagos) AND fk_bank > 0;

    CREATE TEMPORARY TABLE tmp_lc_stock (fk_product INT, fk_entrepot INT, delta DOUBLE,
                                         PRIMARY KEY (fk_product, fk_entrepot))
        SELECT fk_product, fk_entrepot, SUM(value) AS delta FROM llx_stock_mouvement
         WHERE origintype = 'facture' AND fk_origin IN (SELECT id FROM tmp_lc_facturas)
         GROUP BY fk_product, fk_entrepot;

    CREATE TEMPORARY TABLE tmp_lc_eventos (id INT PRIMARY KEY)
        SELECT id FROM llx_actioncomm
         WHERE elementtype IN ('invoice', 'facture') AND fk_element IN (SELECT id FROM tmp_lc_facturas);

    -- ---------------------------------------------------------------------
    -- Verificaciones: lo que este script no sabe deshacer
    -- ---------------------------------------------------------------------
    SELECT COUNT(*) INTO v_n FROM llx_facture WHERE fk_facture_source IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' notas crédito/reemplazos; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_paiement_facture
     WHERE fk_paiement IN (SELECT id FROM tmp_lc_pagos) AND fk_facture NOT IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' pagos compartidos con otras facturas; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_pos_puntos_fidelizacion_detalle WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' movimientos de puntos; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_societe_remise_except WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' descuentos aplicados; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_societe_remise_except WHERE fk_facture_source IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' descuentos originados; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_integros_recibo_caja_detail WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' abonos de recibos de caja; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_integros_paiement_rel WHERE fk_factura IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' cruces de pagos; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_domicilios WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' domicilios; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_integros_remision WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' remisiones; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_categorie_invoice WHERE fk_invoice IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' categorías; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_pos_facture WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' filas de llx_pos_facture; '); END IF;
    SELECT COUNT(*) INTO v_n FROM llx_product_batch_reservation
     WHERE fk_facture_det IN (SELECT rowid FROM llx_facturedet WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas));
    IF v_n > 0 THEN SET v_problemas = CONCAT(v_problemas, v_n, ' reservas de lotes; '); END IF;
    SELECT COUNT(*) INTO v_stock_sin_fila FROM tmp_lc_stock t
     WHERE NOT EXISTS (SELECT 1 FROM llx_product_stock ps
                        WHERE ps.fk_product = t.fk_product AND ps.fk_entrepot = t.fk_entrepot);
    IF v_stock_sin_fila > 0 THEN
        SET v_problemas = CONCAT(v_problemas, v_stock_sin_fila, ' productos/almacén sin fila de stock; ');
    END IF;

    -- ---------------------------------------------------------------------
    -- Informe
    -- ---------------------------------------------------------------------
    CREATE TEMPORARY TABLE tmp_lc_resumen (orden INT AUTO_INCREMENT PRIMARY KEY, concepto VARCHAR(80), filas BIGINT);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'facturas', COUNT(*) FROM tmp_lc_facturas;
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'líneas (facturedet)', COUNT(*) FROM llx_facturedet WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'pagos', COUNT(*) FROM tmp_lc_pagos;
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'movimientos bancarios', COUNT(*) FROM tmp_lc_bancos;
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'movimientos de stock', COUNT(*) FROM llx_stock_mouvement WHERE origintype = 'facture' AND fk_origin IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'productos/almacén a devolver', COUNT(*) FROM tmp_lc_stock;
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'unidades a devolver al stock', ROUND(-SUM(delta)) FROM tmp_lc_stock;
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'asientos contables', COUNT(*) FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' AND fk_doc IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'transacciones DIAN', COUNT(*) FROM llx_facturacione_config_factura_transaccion_dian WHERE fk_factura IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'transacciones DIAN POS', COUNT(*) FROM llx_facturacione_config_factura_pos_transaccion_dian WHERE fk_factura IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'logs DIAN (depuración)', COUNT(*) FROM llx_facturacione_dian_debug_log WHERE fk_factura IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'logs DIAN', COUNT(*) FROM llx_facturacione_log_dian WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'logs DIAN (respaldo)', COUNT(*) FROM llx_facturacione_log_dian_respaldo WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    INSERT INTO tmp_lc_resumen (concepto, filas) SELECT 'eventos de agenda', COUNT(*) FROM tmp_lc_eventos;

    SELECT concepto, filas FROM tmp_lc_resumen ORDER BY orden;

    IF v_problemas <> '' THEN
        SET v_problemas = CONCAT('No se borra nada. Revisar: ', v_problemas);
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_problemas;
    END IF;

    IF IFNULL(p_aplicar, 0) <> 1 THEN
        SELECT 'Solo informe: no se cambió nada. Para aplicar, CALL tmp_limpiar_facturas_carga(prefijo, 1).' AS resultado;
        LEAVE proc;
    END IF;

    -- ---------------------------------------------------------------------
    -- Borrado, en una sola transacción (los hijos antes que los padres)
    -- ---------------------------------------------------------------------
    START TRANSACTION;

    -- Stock: se devuelve lo que descontaron las ventas (value es negativo) y se
    -- recalcula el total del producto como lo hace la venta (SUM de reel).
    UPDATE llx_product_stock ps
      JOIN tmp_lc_stock t ON t.fk_product = ps.fk_product AND t.fk_entrepot = ps.fk_entrepot
       SET ps.reel = ps.reel - t.delta;
    UPDATE llx_product p
      JOIN (SELECT fk_product, SUM(reel) AS total FROM llx_product_stock
             WHERE fk_product IN (SELECT fk_product FROM tmp_lc_stock) GROUP BY fk_product) s
        ON s.fk_product = p.rowid
       SET p.stock = s.total;
    DELETE FROM llx_stock_mouvement
     WHERE origintype = 'facture' AND fk_origin IN (SELECT id FROM tmp_lc_facturas);

    DELETE FROM llx_integros_accounting_bookkeeping
     WHERE doc_type = 'customer_invoice' AND fk_doc IN (SELECT id FROM tmp_lc_facturas);

    DELETE FROM llx_actioncomm_resources WHERE fk_actioncomm IN (SELECT id FROM tmp_lc_eventos);
    DELETE FROM llx_actioncomm WHERE id IN (SELECT id FROM tmp_lc_eventos);

    DELETE FROM llx_facturacione_dian_debug_log WHERE fk_factura IN (SELECT id FROM tmp_lc_facturas);
    DELETE FROM llx_facturacione_log_dian WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    DELETE FROM llx_facturacione_log_dian_respaldo WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    DELETE FROM llx_facturacione_config_factura_transaccion_dian WHERE fk_factura IN (SELECT id FROM tmp_lc_facturas);
    DELETE FROM llx_facturacione_config_factura_pos_transaccion_dian WHERE fk_factura IN (SELECT id FROM tmp_lc_facturas);

    DELETE FROM llx_paiement_facture WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    DELETE FROM llx_bank_url WHERE fk_bank IN (SELECT id FROM tmp_lc_bancos);
    DELETE FROM llx_paiement WHERE rowid IN (SELECT id FROM tmp_lc_pagos);
    DELETE FROM llx_bank WHERE rowid IN (SELECT id FROM tmp_lc_bancos);

    DELETE FROM llx_facturedet_extrafields
     WHERE fk_object IN (SELECT rowid FROM llx_facturedet WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas));
    DELETE FROM llx_facturedet WHERE fk_facture IN (SELECT id FROM tmp_lc_facturas);
    DELETE FROM llx_facture_extrafields WHERE fk_object IN (SELECT id FROM tmp_lc_facturas);
    DELETE FROM llx_facture WHERE rowid IN (SELECT id FROM tmp_lc_facturas);

    COMMIT;

    SELECT CONCAT('Listo: ', (SELECT filas FROM tmp_lc_resumen WHERE orden = 1),
                  ' facturas borradas y su stock devuelto.') AS resultado;

    DROP TEMPORARY TABLE IF EXISTS tmp_lc_facturas, tmp_lc_pagos, tmp_lc_bancos, tmp_lc_stock,
        tmp_lc_eventos, tmp_lc_resumen;
END$$

DELIMITER ;

-- 0 = solo informe; 1 = aplicar.
CALL tmp_limpiar_facturas_carga('CARGA-', 0);

DROP PROCEDURE IF EXISTS tmp_limpiar_facturas_carga;
