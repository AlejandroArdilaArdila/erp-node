-- Propuesta 2026-11-28 (erp-node/docs/analisis-venta-pos.md): bloqueo ordenado de productos
-- antes del upsert de stock. Ejecutar con: mysql <base> < este_archivo.sql
-- (lleva DELIMITER; si el CREATE falla, el DROP ya se ejecutó: restaurar desde el respaldo). Probada en la base de pruebas junto con READ COMMITTED:
-- 50 ventas simultaneas sin deadlocks. Aplicar SOLO junto con apipos-read-committed.patch.
-- sp_pos_crear_ticket_v1 (PROCEDURE)
-- Separado de: functions_sp_pos_ticket_v1.sql (ver docs/sql/SP_RESPALDO_180826 para el historico combinado)
DROP PROCEDURE IF EXISTS sp_pos_crear_ticket_v1;
DELIMITER $$
CREATE PROCEDURE sp_pos_crear_ticket_v1( IN p_fk_facture INT, IN p_fecha DATETIME, IN p_socid INT, IN p_employee_id INT, IN p_pos_source VARCHAR(32), IN p_note_private TEXT, IN p_nivel_precio_global INT, IN p_cash_id INT, IN p_lineas JSON, IN p_metodos_pago JSON, IN p_tipo_fac VARCHAR(10), IN p_ref_local VARCHAR(50), IN p_efectivo INT, IN p_regreso INT, IN p_modo VARCHAR(20), IN p_tipo_numeracion TINYINT, IN p_from_app TINYINT, IN p_ref_local_apertura VARCHAR(30), IN p_direccion_entrega VARCHAR(250), IN p_telefono_entrega VARCHAR(40), IN p_detalle_entrega TEXT, IN p_numero_bolsas INT, IN p_fk_tipo_domicilio INT, IN p_lat DOUBLE, IN p_lng DOUBLE, IN p_id_coupon INT, IN p_total_field DECIMAL(24,8), IN p_eliminar_item TINYINT,
    IN p_numeracion_local TINYINT, IN p_num_fac_local VARCHAR(30), IN p_consecutivo_local INT, IN p_cufe_local VARCHAR(300), IN p_qr_local VARCHAR(1000), IN p_resolucion_local VARCHAR(255), IN p_resolucion_numero_local VARCHAR(50), IN p_software_id_local VARCHAR(100), IN p_fecha_factura_local VARCHAR(30),
    IN p_note_public TEXT, IN p_lineas_calculadas TINYINT
) BEGIN
    DECLARE p_id_factura INT;
    DECLARE p_ref VARCHAR(30);
    DECLARE p_total_ht DECIMAL(24,8);
    DECLARE p_total_tva DECIMAL(24,8);
    DECLARE p_total_ttc DECIMAL(24,8);
    DECLARE p_es_venta_credito INT;
    DECLARE p_id_coupon_final INT;
    DECLARE p_status INT;
    DECLARE p_message VARCHAR(500);
    DECLARE p_status_asientos INT;
    DECLARE p_message_asientos VARCHAR(500);
    DECLARE p_status_dian INT;
    DECLARE p_message_dian VARCHAR(255);
    DECLARE p_cufe_dian VARCHAR(300);
    DECLARE p_qr_dian TEXT;
    DECLARE v_status INT;
    DECLARE v_message VARCHAR(255);
    DECLARE v_resolucion_id INT DEFAULT NULL;
    DECLARE v_id_pago INT;
    DECLARE v_decimales_tot INT DEFAULT 0;
    DECLARE v_decimales_unit INT DEFAULT 0;
    DECLARE v_mode_reglement_id INT;
    DECLARE v_es_venta_credito INT DEFAULT 0;
    DECLARE v_cond_reglement_id INT DEFAULT 0;
    DECLARE v_modo VARCHAR(20);
    DECLARE v_ref_header VARCHAR(30);
    DECLARE v_intento_numeracion INT DEFAULT 0;
    DECLARE v_numeracion_ok TINYINT DEFAULT 0;
    DECLARE v_header_separado TINYINT DEFAULT 0;
    DECLARE v_status_cleanup INT;
    DECLARE v_message_cleanup VARCHAR(255);
    DECLARE v_fk_statut INT;
    DECLARE v_paye INT;
    DECLARE v_tipo_fac_final VARCHAR(10);
    DECLARE v_apertura INT DEFAULT 0;
    DECLARE v_lineas_restantes INT;
    DECLARE v_existing_id INT;
    DECLARE v_en_pedido INT;
    DECLARE v_bloqueo_usuario INT DEFAULT 0;
    DECLARE v_bloqueo_usuario_nombre VARCHAR(255) DEFAULT '';
    DECLARE v_socid INT;
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_idProduct INT;
    DECLARE v_cant DECIMAL(24,8);
    DECLARE v_precio DECIMAL(24,8);
    DECLARE v_tva_tx DECIMAL(7,4);
    DECLARE v_nivel_precio INT;
    DECLARE v_descuento DECIMAL(24,8);
    DECLARE v_discount DOUBLE;
    DECLARE v_lote VARCHAR(128);
    DECLARE v_fk_plantilla INT;
    DECLARE v_observaciones VARCHAR(255);
    DECLARE v_note VARCHAR(255);
    DECLARE v_accion VARCHAR(20);
    DECLARE v_idMetodo INT;
    DECLARE v_valor DECIMAL(24,8);
    DECLARE v_categoria VARCHAR(255);
    DECLARE v_pago_efectivo_id INT DEFAULT NULL;
    DECLARE v_pago_efectivo_valor DECIMAL(24,8) DEFAULT 0;
    DECLARE v_valor_pagado DECIMAL(24,8) DEFAULT 0;
    DECLARE v_valor_credito_total DECIMAL(24,8) DEFAULT 0;
    DECLARE v_valor_restante DECIMAL(24,8);
    DECLARE v_metodos_pago_final JSON;
    DECLARE v_lineas_guardar JSON;
    DECLARE v_stock_disponible INT;
    DECLARE v_warehouse_id INT;
    DECLARE v_producto_faltante VARCHAR(500) DEFAULT '';
    DECLARE v_ventas_sin_stock VARCHAR(50);
    DECLARE v_diag_msg TEXT DEFAULT '';
    DECLARE v_diag_code VARCHAR(10) DEFAULT '';
    DECLARE cur_lineas CURSOR FOR SELECT idProduct, cant, precio, tva_tx, nivelPrecio, descuento, discount, lote, fk_plantilla, observaciones, note, accion FROM JSON_TABLE(p_lineas, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant', precio DECIMAL(24,8) PATH '$.precio', tva_tx DECIMAL(7,4) PATH '$.tva_tx', nivelPrecio INT PATH '$.nivelPrecio', descuento DECIMAL(24,8) PATH '$.descuento', discount DOUBLE PATH '$.discount', lote VARCHAR(128) PATH '$.lote', fk_plantilla INT PATH '$.fk_plantilla', observaciones VARCHAR(255) PATH '$.observaciones', note VARCHAR(255) PATH '$.note', accion VARCHAR(20) PATH '$.accion' )) jt;
    DECLARE cur_metodos CURSOR FOR SELECT idMetodo, valor FROM JSON_TABLE(p_metodos_pago, '$[*]' COLUMNS ( idMetodo INT PATH '$.idMetodo', valor DECIMAL(24,8) PATH '$.valor' )) jt;
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;
    IF IFNULL(p_fk_facture,0) > 0 THEN
        update_body: BEGIN
            DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN
                GET DIAGNOSTICS CONDITION 1 v_diag_code = RETURNED_SQLSTATE, v_diag_msg = MESSAGE_TEXT;
                ROLLBACK;
                SET p_status = 2;
                SET p_message = CONCAT('Error SQL [', v_diag_code, ']: ', v_diag_msg);
            END;
            SET p_status = 1;
            SET p_message = '';
            SET p_id_factura = p_fk_facture;
            SELECT fk_statut, ref INTO v_fk_statut, p_ref FROM llx_facture WHERE rowid = p_fk_facture;
            IF v_fk_statut IS NULL THEN
                SET p_status = 2;
                SET p_message = 'Factura no encontrada';
                SET p_id_factura = NULL;
                LEAVE update_body;
            END IF;
            IF v_fk_statut <> 0 THEN
                SET p_status = 0;
                SET p_message = 'La factura ya está validada. No se puede modificar.';
                LEAVE update_body;
            END IF;
            SELECT IFNULL(en_pedido,0), IFNULL(bloqueo_usuario,0) INTO v_en_pedido, v_bloqueo_usuario FROM llx_facture_extrafields WHERE fk_object = p_fk_facture;
            IF IFNULL(v_en_pedido,0) = 1 THEN
                ROLLBACK;
                SET p_status = 0;
                SET p_message = 'No se puede editar una cotización que está en proceso de pedido';
                SET p_id_factura = NULL;
                LEAVE update_body;
            END IF;
            -- 2026-10-26: ya no se valida bloqueo_usuario (ni provisional ni factura directa): cualquier usuario puede guardar.
            START TRANSACTION;
            IF p_fecha IS NOT NULL THEN
                UPDATE llx_facture SET datef = DATE(p_fecha) WHERE rowid = p_fk_facture;
            END IF;
            IF IFNULL(p_socid,0) > 0 THEN
                UPDATE llx_facture SET fk_soc = p_socid WHERE rowid = p_fk_facture;
            END IF;
            UPDATE llx_facture SET note_private = IFNULL(NULLIF(TRIM(p_note_private), ''), ''), note_public = IFNULL(NULLIF(TRIM(p_note_public), ''), ''), fk_user_modif = p_employee_id WHERE rowid = p_fk_facture;
            IF IFNULL(p_ref_local_apertura,'') <> '' THEN
                CALL sp_pos_validar_apertura_caja(IFNULL(p_from_app,0), p_ref_local_apertura, p_cash_id, v_apertura, v_status, v_message);
                IF v_status = 1 AND IFNULL(v_apertura,0) > 0 THEN
                    UPDATE llx_facture_extrafields SET fk_apertura = v_apertura WHERE fk_object = p_fk_facture;
                END IF;
            END IF;
            DELETE fde FROM llx_facturedet_extrafields fde
                JOIN llx_facturedet fd ON fd.rowid = fde.fk_object
                WHERE fd.fk_facture = p_fk_facture
                  AND fd.fk_product IN (SELECT idProduct FROM JSON_TABLE(p_lineas, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' )) jtd);
            DELETE FROM llx_facturedet
                WHERE fk_facture = p_fk_facture
                  AND fk_product IN (SELECT idProduct FROM JSON_TABLE(p_lineas, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' )) jtd);
            SET v_lineas_guardar = (
                SELECT JSON_ARRAYAGG(JSON_OBJECT(
                    'idProduct', idProduct, 'cant', cant, 'precio', precio, 'tva_tx', tva_tx,
                    'nivelPrecio', nivelPrecio, 'descuento', descuento, 'discount', discount,
                    'lote', lote, 'fk_plantilla', fk_plantilla, 'observaciones', observaciones, 'note', note,
                    'localtax1_tx', localtax1_tx, 'localtax1_type', localtax1_type,
                    'localtax2_tx', localtax2_tx, 'localtax2_type', localtax2_type,
                    'descuentoPorcentaje', descuentoPorcentaje, 'precioUnitario', precioUnitario,
                    'precioUnitarioConIva', precioUnitarioConIva, 'totalSinIva', totalSinIva,
                    'totalIva', totalIva, 'totalConIva', totalConIva,
                    'totalImpuestoLocal1', totalImpuestoLocal1, 'totalImpuestoLocal2', totalImpuestoLocal2,
                    'costoUnitario', costoUnitario, 'ibua', ibua, 'icl', icl, 'adv', adv, 'icui', icui,
                    'impuestoConsumo', impuestoConsumo, 'otrosImpuestos', otrosImpuestos,
                    'retefuente', retefuente, 'reteica', reteica, 'reteiva', reteiva,
                    'ventilation_retefuente', ventilation_retefuente, 'ventilation_reteica', ventilation_reteica, 'ventilation_reteiva', ventilation_reteiva,
                    'tarifa_retencion_aplicada', tarifa_retencion_aplicada, 'base_retencion_aplicada', base_retencion_aplicada
                ))
                FROM JSON_TABLE(p_lineas, '$[*]' COLUMNS (
                    idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant', precio DECIMAL(24,8) PATH '$.precio',
                    tva_tx DECIMAL(7,4) PATH '$.tva_tx', nivelPrecio INT PATH '$.nivelPrecio', descuento DECIMAL(24,8) PATH '$.descuento',
                    discount DOUBLE PATH '$.discount', lote VARCHAR(128) PATH '$.lote', fk_plantilla INT PATH '$.fk_plantilla',
                    observaciones VARCHAR(255) PATH '$.observaciones', note VARCHAR(255) PATH '$.note', accion VARCHAR(20) PATH '$.accion',
                    localtax1_tx DECIMAL(7,4) PATH '$.localtax1_tx', localtax1_type VARCHAR(10) PATH '$.localtax1_type',
                    localtax2_tx DECIMAL(7,4) PATH '$.localtax2_tx', localtax2_type VARCHAR(10) PATH '$.localtax2_type',
                    descuentoPorcentaje DOUBLE PATH '$.descuentoPorcentaje', precioUnitario DECIMAL(24,8) PATH '$.precioUnitario',
                    precioUnitarioConIva DECIMAL(24,8) PATH '$.precioUnitarioConIva', totalSinIva DECIMAL(24,8) PATH '$.totalSinIva',
                    totalIva DECIMAL(24,8) PATH '$.totalIva', totalConIva DECIMAL(24,8) PATH '$.totalConIva',
                    totalImpuestoLocal1 DECIMAL(24,8) PATH '$.totalImpuestoLocal1', totalImpuestoLocal2 DECIMAL(24,8) PATH '$.totalImpuestoLocal2',
                    costoUnitario DECIMAL(24,8) PATH '$.costoUnitario', ibua DECIMAL(24,8) PATH '$.ibua', icl DECIMAL(24,8) PATH '$.icl',
                    adv DECIMAL(24,8) PATH '$.adv', icui DECIMAL(24,8) PATH '$.icui',
                    impuestoConsumo DECIMAL(24,8) PATH '$.impuestoConsumo', otrosImpuestos DECIMAL(24,8) PATH '$.otrosImpuestos',
                    retefuente DECIMAL(24,8) PATH '$.retefuente', reteica DECIMAL(24,8) PATH '$.reteica', reteiva DECIMAL(24,8) PATH '$.reteiva',
                    ventilation_retefuente INT PATH '$.ventilation_retefuente', ventilation_reteica INT PATH '$.ventilation_reteica', ventilation_reteiva INT PATH '$.ventilation_reteiva',
                    tarifa_retencion_aplicada DECIMAL(24,8) PATH '$.tarifa_retencion_aplicada', base_retencion_aplicada DECIMAL(24,8) PATH '$.base_retencion_aplicada'
                )) jtg
                WHERE LOWER(IFNULL(accion,'guardar')) <> 'eliminar'
            );
            SET v_lineas_guardar = IFNULL(v_lineas_guardar, JSON_ARRAY());
            -- Todas las lineas llegan ya calculadas por el cliente (confirmado
            -- 2026-09: aplica a TODO modo, no solo provisional) - siempre se
            -- insertan tal cual, sin pasar por sp_pos_calc_price_total.
            CALL sp_pos_crear_lineas_factura_bulk(p_fk_facture, v_lineas_guardar, p_nivel_precio_global, v_decimales_tot, v_decimales_unit, 1, v_status, v_message);
            IF v_status <> 1 THEN
                ROLLBACK;
                SET p_status = 2;
                SET p_message = v_message;
                LEAVE update_body;
            END IF;
            IF IFNULL(p_eliminar_item,0) = 1 THEN
                DELETE FROM llx_facturedet_extrafields WHERE fk_object IN ( SELECT rowid FROM llx_facturedet WHERE fk_facture = p_fk_facture AND fk_product > 0 AND fk_product NOT IN ( SELECT IFNULL(idProduct,0) FROM JSON_TABLE(p_lineas, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR )) jtx ) );
                DELETE FROM llx_facturedet WHERE fk_facture = p_fk_facture AND fk_product > 0 AND fk_product NOT IN ( SELECT IFNULL(idProduct,0) FROM JSON_TABLE(p_lineas, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct' DEFAULT '0' ON EMPTY DEFAULT '0' ON ERROR )) jtx );
            END IF;
            SET v_modo = LOWER(IFNULL(p_modo, 'normal'));
            IF v_modo NOT IN ('normal', 'borrador', 'provisional') THEN
                ROLLBACK;
                SET p_status = 2;
                SET p_message = CONCAT('p_modo invalido [', p_modo, ']. Valores validos: normal, borrador, provisional');
                LEAVE update_body;
            END IF;
            IF v_modo = 'normal' THEN
                SELECT fk_soc INTO v_socid FROM llx_facture WHERE rowid = p_fk_facture;
                SET v_es_venta_credito = 0;
                SET v_done = 0;
                OPEN cur_metodos;
                read_loop_credito_upd: LOOP
                    FETCH cur_metodos INTO v_idMetodo, v_valor;
                    IF v_done THEN
                        LEAVE read_loop_credito_upd;
                    END IF;
                    SELECT UPPER(IFNULL(c.label,'')) INTO v_categoria FROM llx_bank_account ba LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid LEFT JOIN llx_categorie c ON c.rowid = ca.fk_categorie WHERE ba.rowid = v_idMetodo LIMIT 1;
                    IF v_categoria = 'CREDITO' THEN
                        SET v_es_venta_credito = 1;
                    END IF;
                END LOOP;
                CLOSE cur_metodos;
                SET p_es_venta_credito = v_es_venta_credito;
                IF v_es_venta_credito = 1 THEN
                    SELECT IFNULL(cond_reglement, 0) INTO v_cond_reglement_id FROM llx_societe WHERE rowid = v_socid;
                    IF IFNULL(v_cond_reglement_id, 0) = 0 THEN
                        SELECT CAST(value AS UNSIGNED) INTO v_cond_reglement_id FROM llx_const WHERE name = 'POS_TERMINOS_PAGO_DEFAULT' AND entity = 1 LIMIT 1;
                    END IF;
                    IF IFNULL(v_cond_reglement_id, 0) = 0 THEN
                        ROLLBACK;
                        SET p_status = 2;
                        SET p_message = 'Venta a credito requiere terminos de pago. Configure los terminos en la ficha del cliente o en la configuracion del modulo POS.';
                        SET p_id_factura = NULL;
                        LEAVE update_body;
                    END IF;
                END IF;
                SELECT COUNT(*) INTO v_lineas_restantes FROM llx_facturedet WHERE fk_facture = p_fk_facture;
                IF v_lineas_restantes = 0 THEN
                    ROLLBACK;
                    SET p_status = 2;
                    SET p_message = 'No se puede facturar: la factura no tiene líneas';
                    SET p_id_factura = NULL;
                    LEAVE update_body;
                END IF;
                IF IFNULL(p_numeracion_local,0) = 1 THEN
                    -- El servidor local (offline) ya calculo y entrego este
                    -- consecutivo al cliente: usarlo tal cual, sin llamar a
                    -- sp_pos_numerar_factura (generaria uno nuevo y duplicado).
                    SET p_ref = p_num_fac_local;
                ELSE
                    SELECT CASE IFNULL(p_tipo_numeracion,2) WHEN 1 THEN fk_resolucion_factura WHEN 3 THEN fk_resolucion_borrador ELSE fk_resolucion_pos END INTO v_resolucion_id FROM llx_pos_cash WHERE rowid = p_cash_id;
                    CALL sp_pos_numerar_factura(IFNULL(p_tipo_numeracion, 2), 0, v_resolucion_id, p_ref, v_status, v_message);
                    IF v_status <> 1 THEN
                        ROLLBACK;
                        SET p_status = 2;
                        SET p_message = v_message;
                        SET p_id_factura = NULL;
                        LEAVE update_body;
                    END IF;
                    -- El ref recien asignado deja de ser PROV: aqui se sabe con certeza
                    -- cual resolucion lo genero (v_resolucion_id, de llx_pos_cash), asi que
                    -- se guarda directo en vez de tener que adivinarla despues por prefijo
                    -- (ver sp_pos_asignar_idresolucion_factura). Cubre tanto factura nueva
                    -- como factura que viene de cotizacion (p_fk_facture ya existia con PROV).
                    IF EXISTS (SELECT 1 FROM llx_facture_extrafields WHERE fk_object = p_fk_facture) THEN
                        UPDATE llx_facture_extrafields SET idresolucion = v_resolucion_id WHERE fk_object = p_fk_facture;
                    ELSE
                        INSERT INTO llx_facture_extrafields (fk_object, idresolucion) VALUES (p_fk_facture, v_resolucion_id);
                    END IF;
                END IF;
                SET v_ref_header = p_ref;
                SET v_tipo_fac_final = p_tipo_fac;
                IF v_es_venta_credito = 0 THEN
                    SET v_fk_statut = 2;
                    SET v_paye = 1;
                ELSE
                    SET v_fk_statut = 1;
                    SET v_paye = 0;
                END IF;
                SELECT idMetodo INTO v_mode_reglement_id FROM JSON_TABLE(p_metodos_pago, '$[0]' COLUMNS (idMetodo INT PATH '$.idMetodo')) jt;
                UPDATE llx_facture SET ref = v_ref_header, fk_statut = v_fk_statut, paye = v_paye, fk_mode_reglement = v_mode_reglement_id, fk_cond_reglement = IF(v_es_venta_credito = 1, v_cond_reglement_id, 1) WHERE rowid = p_fk_facture;
                CALL sp_pos_recalcular_totales_factura(p_fk_facture, 1, p_total_ht, p_total_tva, p_total_ttc, v_status);
                SET p_id_coupon_final = p_id_coupon;
                IF IFNULL(p_id_coupon, 0) > 0 THEN
                    CALL sp_pos_aplicar_cupon(p_id_coupon, p_total_field, p_fk_facture, p_id_coupon_final, v_status, v_message);
                    IF v_status <> 1 THEN
                        ROLLBACK;
                        SET p_status = 2;
                        SET p_message = v_message;
                        SET p_id_factura = NULL;
                        LEAVE update_body;
                    END IF;
                END IF;
                SET v_done = 0;
                OPEN cur_metodos;
                pagos_loop_upd: LOOP
                    FETCH cur_metodos INTO v_idMetodo, v_valor;
                    IF v_done THEN
                        LEAVE pagos_loop_upd;
                    END IF;
                    SELECT UPPER(IFNULL(c.label,'')) INTO v_categoria FROM llx_bank_account ba LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid LEFT JOIN llx_categorie c ON c.rowid = ca.fk_categorie WHERE ba.rowid = v_idMetodo LIMIT 1;
                    IF v_categoria = 'EFECTIVO' THEN
                        SET v_pago_efectivo_id = v_idMetodo;
                        SET v_pago_efectivo_valor = v_valor;
                    ELSEIF v_categoria = 'CREDITO' THEN
                        SET v_valor_credito_total = v_valor_credito_total + v_valor;
                    ELSE
                        CALL sp_pos_registrar_pago(p_fk_facture, v_idMetodo, v_valor, p_employee_id, NULL, 1, p_fecha, v_id_pago, v_status, v_message);
                        IF v_status <> 1 THEN
                            CLOSE cur_metodos;
                            ROLLBACK;
                            SET p_status = 2;
                            SET p_message = v_message;
                            SET p_id_factura = NULL;
                            LEAVE update_body;
                        END IF;
                        SET v_valor_pagado = v_valor_pagado + v_valor;
                    END IF;
                END LOOP;
                CLOSE cur_metodos;
                IF v_pago_efectivo_id IS NOT NULL THEN
                    SET v_valor_restante = p_total_ttc - v_valor_pagado - v_valor_credito_total;
                    IF v_valor_restante > 0 THEN
                        CALL sp_pos_registrar_pago(p_fk_facture, v_pago_efectivo_id, v_valor_restante, p_employee_id, NULL, 1, p_fecha, v_id_pago, v_status, v_message);
                        IF v_status <> 1 THEN
                            ROLLBACK;
                            SET p_status = 2;
                            SET p_message = v_message;
                            SET p_id_factura = NULL;
                            LEAVE update_body;
                        END IF;
                    END IF;
                END IF;
                SET v_valor_restante = p_total_ttc - v_valor_pagado - v_valor_credito_total;
                SELECT JSON_ARRAYAGG(JSON_SET(metodo_json, '$.valor', IF(idMetodo = 3, v_valor_restante, valor))) INTO v_metodos_pago_final FROM JSON_TABLE(p_metodos_pago, '$[*]' COLUMNS ( metodo_json JSON PATH '$', idMetodo INT PATH '$.idMetodo', valor DECIMAL(24,8) PATH '$.valor' )) jt WHERE NOT (idMetodo = 3 AND v_valor_restante <= 0);
                -- Almacen: primero el de la apertura activa (si se resolvio arriba),
                -- con respaldo al fk_warehouse de siempre en llx_pos_cash si la
                -- apertura no trae uno (p_from_app=1, o sin p_ref_local_apertura).
                IF IFNULL(v_apertura, 0) > 0 THEN
                    SELECT fk_warehouse INTO v_warehouse_id FROM llx_integrospos_terminal_aperturacierre WHERE rowid = v_apertura;
                END IF;
                IF IFNULL(v_warehouse_id, 0) <= 0 THEN
                    SELECT fk_warehouse INTO v_warehouse_id FROM llx_pos_cash WHERE rowid = p_cash_id;
                END IF;
                IF IFNULL(v_warehouse_id, 0) > 0 THEN
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas;
                    CREATE TEMPORARY TABLE tmp_stock_lineas (idProduct INT, cant DECIMAL(24,8));
                    INSERT INTO tmp_stock_lineas SELECT fd.fk_product, fn_pos_stock_cant(fd.qty) FROM llx_facturedet fd WHERE fd.fk_facture = p_fk_facture AND fd.qty > 0;
                    INSERT INTO llx_stock_mouvement (datem, fk_product, fk_entrepot, value, type_mouvement, fk_user_author, label, price, fk_origin, origintype, fk_projet) SELECT NOW(), idProduct, v_warehouse_id, -cant, 2, p_employee_id, CONCAT('Factura POS ', v_ref_header), 0, p_fk_facture, 'facture', 0 FROM tmp_stock_lineas;
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado;
                    CREATE TEMPORARY TABLE tmp_stock_agregado (idProduct INT PRIMARY KEY, total_cant DECIMAL(24,8));
                    INSERT INTO tmp_stock_agregado SELECT idProduct, SUM(cant) FROM tmp_stock_lineas GROUP BY idProduct ORDER BY idProduct;
                    -- Descuenta el stock por almacen. Antes esto usaba un cursor con INNER JOIN
                    -- contra llx_product_stock, que se SALTABA en silencio cualquier producto sin
                    -- una fila previa en ese almacen (ej. primera venta con VENTAS_SIN_STOCK
                    -- habilitado): el movimiento quedaba en llx_stock_mouvement pero el stock del
                    -- producto nunca bajaba. El upsert crea la fila si hace falta.
                    -- Bloquea los productos de la venta en orden de id ANTES del upsert de stock: evita el
                    -- deadlock entre el S del chequeo de la FK y el X de UPDATE llx_product (ADR 0004, regla 3).
                    SELECT GROUP_CONCAT(p.rowid ORDER BY p.rowid) INTO @v_productos_bloqueados FROM llx_product p WHERE p.rowid IN (SELECT idProduct FROM tmp_stock_agregado) ORDER BY p.rowid FOR UPDATE;
                    INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel)
                    SELECT idProduct, v_warehouse_id, -total_cant FROM tmp_stock_agregado
                    ON DUPLICATE KEY UPDATE reel = reel + VALUES(reel);
                    -- Recalcula el stock total denormalizado de llx_product (lo que leen listados/
                    -- busqueda de producto) - antes nunca se tocaba en este flujo.
                    UPDATE llx_product p
                    JOIN tmp_stock_agregado t ON t.idProduct = p.rowid
                    SET p.stock = (SELECT IFNULL(SUM(reel), 0) FROM llx_product_stock WHERE fk_product = p.rowid);
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado;
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas;
                END IF;
                CALL sp_pos_upsert_extrafields_factura(p_fk_facture, v_tipo_fac_final, CAST(IFNULL(v_metodos_pago_final, p_metodos_pago) AS CHAR), p_efectivo, p_regreso, v_apertura, p_ref_local, p_fecha, v_status);
                CALL sp_pos_insertar_domicilio(p_fk_facture, p_direccion_entrega, p_telefono_entrega, p_detalle_entrega, p_numero_bolsas, p_fk_tipo_domicilio, v_status);
                CALL sp_pos_insertar_coordenadas(p_fk_facture, p_employee_id, IFNULL(p_from_app,0), p_lat, p_lng, v_status);
                IF v_es_venta_credito = 0 THEN
                    CALL sp_pos_cerrar_factura(p_fk_facture, p_employee_id, p_fecha, v_status);
                ELSE
                    CALL sp_pos_cerrar_factura_credito(p_fk_facture, p_cash_id, v_status);
                END IF;
                CALL sp_pos_acumular_puntos_fidelizacion(p_fk_facture, v_socid, p_total_ht + p_total_tva, v_status, v_message);
                IF v_status <> 1 THEN
                    ROLLBACK;
                    SET p_status = 2;
                    SET p_message = v_message;
                    SET p_id_factura = NULL;
                    LEAVE update_body;
                END IF;
                IF v_tipo_fac_final IN ('1','2','3') THEN
                    -- Si la contabilidad falla la factura y sus movimientos de inventario se
                    -- guardan igual (el SP solo deshace lo contable); queda sin asientos y el
                    -- error se devuelve en statusAsientos/messageAsientos y en la agenda.
                    CALL sp_pos_generar_asientos_contables(p_fk_facture, 'Validación de factura de cliente', p_employee_id, 0, 0, p_status_asientos, p_message_asientos);
                END IF;
                UPDATE llx_facture_extrafields SET en_pedido = NULL, bloqueo_usuario = 0 WHERE fk_object = p_fk_facture;
                COMMIT;
                CALL sp_pos_registrar_evento_factura(p_fk_facture, v_socid, p_employee_id, 'AC_OTH_AUTO', 'AC_BILL_VALIDATE',
                    CONCAT('Factura ', IFNULL(p_ref, ''), ' validada'), NULL);
                IF IFNULL(p_status_asientos, 1) <> 1 THEN
                    CALL sp_pos_registrar_evento_factura(p_fk_facture, v_socid, p_employee_id, 'AC_OTH', 'AC_OTH',
                        CONCAT('Factura ', IFNULL(p_ref, ''), ' guardada sin contabilizar'), p_message_asientos);
                END IF;
                SET p_status = 1;
                SET p_message = CONCAT('OK (actualizacion, facturada', IF(v_es_venta_credito=1,',credito',''), ')');
                IF v_tipo_fac_final IN ('1','2') THEN
                    IF IFNULL(p_numeracion_local,0) = 1 THEN
                        -- Sembrar primero el CUFE/QR locales (persisten aunque el
                        -- armado del JSON completo falle), luego armar el JSON
                        -- completo de una vez: armar_json_factura_interna reusa el
                        -- CUFE recien sembrado (no lo recalcula).
                        CALL sp_pos_dian_sembrar_numeracion_local(p_fk_facture, v_tipo_fac_final, p_cufe_local, p_qr_local, p_fecha_factura_local, p_num_fac_local, p_consecutivo_local, p_resolucion_local, p_resolucion_numero_local, p_software_id_local, p_status_dian, p_message_dian, p_cufe_dian, p_qr_dian);
                    END IF;
                    CALL sp_pos_dian_armar_json_factura_interna(p_fk_facture, 0, p_status_dian, p_message_dian, p_cufe_dian, p_qr_dian);
                END IF;
            ELSE
                CALL sp_pos_recalcular_totales_factura(p_fk_facture, 0, p_total_ht, p_total_tva, p_total_ttc, v_status);
                UPDATE llx_facture_extrafields SET bloqueo_usuario = p_employee_id WHERE fk_object = p_fk_facture;
                COMMIT;
                SELECT fk_soc INTO v_socid FROM llx_facture WHERE rowid = p_fk_facture;
                CALL sp_pos_registrar_evento_factura(p_fk_facture, v_socid, p_employee_id, 'AC_OTH', 'AC_OTH',
                    CONCAT('Se actualizaron ', JSON_LENGTH(p_lineas), ' línea(s) en factura ', IFNULL(p_ref, '')), NULL);
                SET p_status = 1;
                SET p_message = 'OK (actualizacion)';
            END IF;
        END;
    ELSE
        proc_body: BEGIN
            DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN
                GET DIAGNOSTICS CONDITION 1 v_diag_code = RETURNED_SQLSTATE, v_diag_msg = MESSAGE_TEXT;
                ROLLBACK;
                IF v_header_separado = 1 THEN
                    CALL sp_pos_ticket_liberar_numero_interna(p_id_factura, v_status_cleanup, v_message_cleanup);
                END IF;
                SET p_status = 2;
                SET p_message = CONCAT('Error SQL [', v_diag_code, ']: ', v_diag_msg);
                SET p_id_factura = NULL;
            END;
            SET p_status = 1;
            SET p_message = '';
            SET p_status_asientos = NULL;
            SET p_message_asientos = NULL;
            SET p_status_dian = NULL;
            SET p_message_dian = NULL;
            SET p_cufe_dian = NULL;
            SET p_qr_dian = NULL;
            SET p_es_venta_credito = 0;
            IF IFNULL(p_ref_local,'') <> '' THEN
                SET v_existing_id = NULL;
                SELECT fe.fk_object INTO v_existing_id FROM llx_facture_extrafields fe JOIN llx_facture f ON f.rowid = fe.fk_object AND f.type = 0 WHERE fe.ref_local = p_ref_local LIMIT 1;
                IF v_existing_id IS NOT NULL THEN
                    SELECT f.ref, f.total_ht, f.total_tva, f.total_ttc INTO p_ref, p_total_ht, p_total_tva, p_total_ttc FROM llx_facture f WHERE f.rowid = v_existing_id;
                    SET p_id_factura = v_existing_id;
                    SET p_status = 1;
                    SET p_message = 'ref_local duplicada, retornando ticket existente';
                    LEAVE proc_body;
                END IF;
            END IF;
            SET v_modo = LOWER(IFNULL(p_modo, 'normal'));
            IF v_modo NOT IN ('normal', 'borrador', 'provisional') THEN
                SET p_status = 2;
                SET p_message = CONCAT('p_modo invalido [', p_modo, ']. Valores validos: normal, borrador, provisional');
                LEAVE proc_body;
            END IF;
            SET v_done = 0;
            OPEN cur_metodos;
            read_loop_credito: LOOP
                FETCH cur_metodos INTO v_idMetodo, v_valor;
                IF v_done THEN
                    LEAVE read_loop_credito;
                END IF;
                SELECT UPPER(IFNULL(c.label,'')) INTO v_categoria FROM llx_bank_account ba LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid LEFT JOIN llx_categorie c ON c.rowid = ca.fk_categorie WHERE ba.rowid = v_idMetodo LIMIT 1;
                IF v_categoria = 'CREDITO' THEN
                    SET v_es_venta_credito = 1;
                END IF;
            END LOOP;
            CLOSE cur_metodos;
            SET p_es_venta_credito = v_es_venta_credito;
            IF v_es_venta_credito = 1 AND v_modo <> 'normal' THEN
                SET p_status = 2;
                SET p_message = 'Venta a credito solo soportada en modo normal';
                LEAVE proc_body;
            END IF;
            IF v_es_venta_credito = 1 THEN
                SELECT IFNULL(cond_reglement, 0) INTO v_cond_reglement_id FROM llx_societe WHERE rowid = p_socid;
                IF IFNULL(v_cond_reglement_id, 0) = 0 THEN
                    SELECT CAST(value AS UNSIGNED) INTO v_cond_reglement_id FROM llx_const WHERE name = 'POS_TERMINOS_PAGO_DEFAULT' AND entity = 1 LIMIT 1;
                END IF;
                IF IFNULL(v_cond_reglement_id, 0) = 0 THEN
                    SET p_status = 2;
                    SET p_message = 'Venta a credito requiere terminos de pago. Configure los terminos en la ficha del cliente o en la configuracion del modulo POS.';
                    LEAVE proc_body;
                END IF;
            END IF;
            SELECT value INTO v_ventas_sin_stock FROM llx_const WHERE name = 'VENTAS_SIN_STOCK' AND entity = 1 LIMIT 1;
            IF v_ventas_sin_stock IS NULL THEN
                SET v_done = 0;
                OPEN cur_lineas;
                stock_loop: LOOP
                    FETCH cur_lineas INTO v_idProduct, v_cant, v_precio, v_tva_tx, v_nivel_precio, v_descuento, v_discount, v_lote, v_fk_plantilla, v_observaciones, v_note, v_accion;
                    IF v_done THEN
                        LEAVE stock_loop;
                    END IF;
                    IF (SELECT IFNULL(fk_product_type,0) FROM llx_product WHERE rowid = v_idProduct) = 0 THEN
                        SELECT IFNULL(lps.reel, 0) INTO v_stock_disponible FROM llx_product_stock lps LEFT JOIN llx_pos_cash lpc ON lpc.fk_warehouse = lps.fk_entrepot WHERE lps.fk_product = v_idProduct AND lpc.rowid = p_cash_id LIMIT 1;
                        IF IFNULL(v_stock_disponible,0) < v_cant THEN
                            SET v_producto_faltante = CONCAT(v_producto_faltante, IF(v_producto_faltante='','',', '), 'producto id ', v_idProduct, ' (disponible ', IFNULL(v_stock_disponible,0), ', solicitado ', v_cant, ')');
                        END IF;
                    END IF;
                END LOOP;
                CLOSE cur_lineas;
                IF v_producto_faltante <> '' THEN
                    SET p_status = 2;
                    SET p_message = CONCAT('Stock insuficiente: ', v_producto_faltante);
                    LEAVE proc_body;
                END IF;
            END IF;
            CALL sp_pos_validar_apertura_caja(IFNULL(p_from_app,0), p_ref_local_apertura, p_cash_id, v_apertura, v_status, v_message);
            IF v_status <> 1 THEN
                SET p_status = 2;
                SET p_message = v_message;
                SET p_id_factura = NULL;
                LEAVE proc_body;
            END IF;
            SELECT idMetodo INTO v_mode_reglement_id FROM JSON_TABLE(p_metodos_pago, '$[0]' COLUMNS (idMetodo INT PATH '$.idMetodo')) jt;
            IF v_modo = 'normal' AND v_es_venta_credito = 0 THEN
                SET v_fk_statut = 2;
                SET v_paye = 1;
            ELSEIF v_modo = 'normal' AND v_es_venta_credito = 1 THEN
                SET v_fk_statut = 1;
                SET v_paye = 0;
            ELSE
                SET v_fk_statut = 0;
                SET v_paye = 0;
            END IF;
            IF v_modo = 'provisional' THEN
                SET v_ref_header = NULL;
                SET v_tipo_fac_final = p_tipo_fac;
                START TRANSACTION;
                CALL sp_pos_crear_factura_header(v_ref_header, p_socid, p_pos_source, v_mode_reglement_id, IF(v_es_venta_credito=1, v_cond_reglement_id, 1), p_note_private, p_employee_id, v_fk_statut, v_paye, 0, IFNULL(p_note_public, ''), p_fecha, p_id_factura, p_ref, v_status, v_message);
                IF v_status <> 1 THEN
                    ROLLBACK;
                    SET p_status = 2;
                    SET p_message = v_message;
                    SET p_id_factura = NULL;
                    LEAVE proc_body;
                END IF;
            ELSEIF IFNULL(p_numeracion_local,0) = 1 THEN
                -- Numeracion local: el servidor local (offline) ya calculo y
                -- entrego este consecutivo al cliente. Se usa tal cual, sin el
                -- loop de reintento con otro numero del flujo normal - si este
                -- numero puntual ya existe (choque real), hay que resolverlo a
                -- mano, no disimularlo asignando uno distinto al que el
                -- cliente ya registro localmente.
                SET p_ref = p_num_fac_local;
                SET v_ref_header = p_ref;
                SET v_tipo_fac_final = p_tipo_fac;
                START TRANSACTION;
                CALL sp_pos_crear_factura_header(v_ref_header, p_socid, p_pos_source, v_mode_reglement_id, IF(v_es_venta_credito=1, v_cond_reglement_id, 1), p_note_private, p_employee_id, v_fk_statut, v_paye, 0, IFNULL(p_note_public, ''), p_fecha, p_id_factura, p_ref, v_status, v_message);
                IF v_status <> 1 THEN
                    ROLLBACK;
                    SET p_status = 2;
                    SET p_message = v_message;
                    SET p_id_factura = NULL;
                    LEAVE proc_body;
                END IF;
                SET v_header_separado = 1;
                START TRANSACTION;
            ELSE
                numeracion_retry: LOOP
                    SET v_intento_numeracion = v_intento_numeracion + 1;
                    SELECT CASE IFNULL(p_tipo_numeracion,2) WHEN 1 THEN fk_resolucion_factura WHEN 3 THEN fk_resolucion_borrador ELSE fk_resolucion_pos END INTO v_resolucion_id FROM llx_pos_cash WHERE rowid = p_cash_id;
                    CALL sp_pos_numerar_factura(IFNULL(p_tipo_numeracion, 2), 0, v_resolucion_id, p_ref, v_status, v_message);
                    IF v_status <> 1 THEN
                        SET p_status = 2;
                        SET p_message = v_message;
                        SET p_id_factura = NULL;
                        LEAVE proc_body;
                    END IF;
                    SET v_ref_header = p_ref;
                    SET v_tipo_fac_final = p_tipo_fac;
                    SET v_numeracion_ok = 0;
                    intento_header: BEGIN
                        DECLARE EXIT HANDLER FOR 1062 BEGIN
                            ROLLBACK;
                            SET v_numeracion_ok = 0;
                        END;
                        START TRANSACTION;
                        CALL sp_pos_crear_factura_header(v_ref_header, p_socid, p_pos_source, v_mode_reglement_id, IF(v_es_venta_credito=1, v_cond_reglement_id, 1), p_note_private, p_employee_id, v_fk_statut, v_paye, 0, IFNULL(p_note_public, ''), p_fecha, p_id_factura, p_ref, v_status, v_message);
                        IF v_status <> 1 THEN
                            ROLLBACK;
                            SET p_status = 2;
                            SET p_message = v_message;
                            SET p_id_factura = NULL;
                            LEAVE proc_body;
                        END IF;
                        COMMIT;
                        SET v_numeracion_ok = 1;
                    END;
                    IF v_numeracion_ok = 1 THEN
                        LEAVE numeracion_retry;
                    END IF;
                    IF v_intento_numeracion >= 30 THEN
                        SET p_status = 2;
                        SET p_message = 'No se pudo asignar un número de factura tras varios intentos (alta concurrencia) - intente de nuevo';
                        SET p_id_factura = NULL;
                        LEAVE proc_body;
                    END IF;
                    DO SLEEP(RAND() * 0.05);
                END LOOP numeracion_retry;
                -- El ref recien asignado deja de ser PROV: aqui se sabe con certeza cual
                -- resolucion lo genero (v_resolucion_id, de llx_pos_cash), asi que se
                -- guarda directo en vez de tener que adivinarla despues por prefijo (ver
                -- sp_pos_asignar_idresolucion_factura).
                IF EXISTS (SELECT 1 FROM llx_facture_extrafields WHERE fk_object = p_id_factura) THEN
                    UPDATE llx_facture_extrafields SET idresolucion = v_resolucion_id WHERE fk_object = p_id_factura;
                ELSE
                    INSERT INTO llx_facture_extrafields (fk_object, idresolucion) VALUES (p_id_factura, v_resolucion_id);
                END IF;
                SET v_header_separado = 1;
                START TRANSACTION;
            END IF;
            -- Todas las lineas llegan ya calculadas - ver comentario en el otro
            -- CALL (update_body).
            CALL sp_pos_crear_lineas_factura_bulk(p_id_factura, p_lineas, p_nivel_precio_global, v_decimales_tot, v_decimales_unit, 1, v_status, v_message);
            IF v_status <> 1 THEN
                ROLLBACK;
                IF v_header_separado = 1 THEN
                    CALL sp_pos_ticket_liberar_numero_interna(p_id_factura, v_status_cleanup, v_message_cleanup);
                END IF;
                SET p_status = 2;
                SET p_message = v_message;
                SET p_id_factura = NULL;
                LEAVE proc_body;
            END IF;
            CALL sp_pos_recalcular_totales_factura(p_id_factura, IF(v_modo = 'normal', 1, 0), p_total_ht, p_total_tva, p_total_ttc, v_status);
            SET p_id_coupon_final = p_id_coupon;
            IF v_modo = 'normal' AND IFNULL(p_id_coupon, 0) > 0 THEN
                CALL sp_pos_aplicar_cupon(p_id_coupon, p_total_field, p_id_factura, p_id_coupon_final, v_status, v_message);
                IF v_status <> 1 THEN
                    ROLLBACK;
                    IF v_header_separado = 1 THEN
                        CALL sp_pos_ticket_liberar_numero_interna(p_id_factura, v_status_cleanup, v_message_cleanup);
                    END IF;
                    SET p_status = 2;
                    SET p_message = v_message;
                    SET p_id_factura = NULL;
                    LEAVE proc_body;
                END IF;
            END IF;
            IF v_modo = 'normal' THEN
                SET v_done = 0;
                OPEN cur_metodos;
                pagos_loop: LOOP
                    FETCH cur_metodos INTO v_idMetodo, v_valor;
                    IF v_done THEN
                        LEAVE pagos_loop;
                    END IF;
                    SELECT UPPER(IFNULL(c.label,'')) INTO v_categoria FROM llx_bank_account ba LEFT JOIN llx_categorie_account ca ON ca.fk_account = ba.rowid LEFT JOIN llx_categorie c ON c.rowid = ca.fk_categorie WHERE ba.rowid = v_idMetodo LIMIT 1;
                    IF v_categoria = 'EFECTIVO' THEN
                        SET v_pago_efectivo_id = v_idMetodo;
                        SET v_pago_efectivo_valor = v_valor;
                    ELSEIF v_categoria = 'CREDITO' THEN
                        SET v_valor_credito_total = v_valor_credito_total + v_valor;
                    ELSE
                        CALL sp_pos_registrar_pago(p_id_factura, v_idMetodo, v_valor, p_employee_id, NULL, 1, p_fecha, v_id_pago, v_status, v_message);
                        IF v_status <> 1 THEN
                            CLOSE cur_metodos;
                            ROLLBACK;
                            IF v_header_separado = 1 THEN
                                CALL sp_pos_ticket_liberar_numero_interna(p_id_factura, v_status_cleanup, v_message_cleanup);
                            END IF;
                            SET p_status = 2;
                            SET p_message = v_message;
                            SET p_id_factura = NULL;
                            LEAVE proc_body;
                        END IF;
                        SET v_valor_pagado = v_valor_pagado + v_valor;
                    END IF;
                END LOOP;
                CLOSE cur_metodos;
                IF v_pago_efectivo_id IS NOT NULL THEN
                    SET v_valor_restante = p_total_ttc - v_valor_pagado - v_valor_credito_total;
                    IF v_valor_restante > 0 THEN
                        CALL sp_pos_registrar_pago(p_id_factura, v_pago_efectivo_id, v_valor_restante, p_employee_id, NULL, 1, p_fecha, v_id_pago, v_status, v_message);
                        IF v_status <> 1 THEN
                            ROLLBACK;
                            IF v_header_separado = 1 THEN
                                CALL sp_pos_ticket_liberar_numero_interna(p_id_factura, v_status_cleanup, v_message_cleanup);
                            END IF;
                            SET p_status = 2;
                            SET p_message = v_message;
                            SET p_id_factura = NULL;
                            LEAVE proc_body;
                        END IF;
                    END IF;
                END IF;
                SET v_valor_restante = p_total_ttc - v_valor_pagado - v_valor_credito_total;
                SELECT JSON_ARRAYAGG(JSON_SET(metodo_json, '$.valor', IF(idMetodo = 3, v_valor_restante, valor))) INTO v_metodos_pago_final FROM JSON_TABLE(p_metodos_pago, '$[*]' COLUMNS ( metodo_json JSON PATH '$', idMetodo INT PATH '$.idMetodo', valor DECIMAL(24,8) PATH '$.valor' )) jt WHERE NOT (idMetodo = 3 AND v_valor_restante <= 0);
            ELSE
                SET v_metodos_pago_final = p_metodos_pago;
            END IF;
            IF v_modo = 'normal' THEN
                -- Almacen: primero el de la apertura activa (ya resuelta arriba en
                -- v_apertura), con respaldo al fk_warehouse de siempre en
                -- llx_pos_cash si la apertura no trae uno (p_from_app=1).
                IF IFNULL(v_apertura, 0) > 0 THEN
                    SELECT fk_warehouse INTO v_warehouse_id FROM llx_integrospos_terminal_aperturacierre WHERE rowid = v_apertura;
                END IF;
                IF IFNULL(v_warehouse_id, 0) <= 0 THEN
                    SELECT fk_warehouse INTO v_warehouse_id FROM llx_pos_cash WHERE rowid = p_cash_id;
                END IF;
                IF IFNULL(v_warehouse_id, 0) > 0 THEN
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas;
                    CREATE TEMPORARY TABLE tmp_stock_lineas (idProduct INT, cant DECIMAL(24,8));
                    INSERT INTO tmp_stock_lineas SELECT jt.idProduct, fn_pos_stock_cant(jt.cant) FROM JSON_TABLE(p_lineas, '$[*]' COLUMNS ( idProduct INT PATH '$.idProduct', cant DECIMAL(24,8) PATH '$.cant' )) jt WHERE jt.idProduct IS NOT NULL AND jt.cant > 0;
                    INSERT INTO llx_stock_mouvement (datem, fk_product, fk_entrepot, value, type_mouvement, fk_user_author, label, price, fk_origin, origintype, fk_projet) SELECT NOW(), idProduct, v_warehouse_id, -cant, 2, p_employee_id, CONCAT('Factura POS ', v_ref_header), 0, p_id_factura, 'facture', 0 FROM tmp_stock_lineas;
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado;
                    CREATE TEMPORARY TABLE tmp_stock_agregado (idProduct INT PRIMARY KEY, total_cant DECIMAL(24,8));
                    INSERT INTO tmp_stock_agregado SELECT idProduct, SUM(cant) FROM tmp_stock_lineas GROUP BY idProduct ORDER BY idProduct;
                    -- Descuenta el stock por almacen. Antes esto usaba un cursor con INNER JOIN
                    -- contra llx_product_stock, que se SALTABA en silencio cualquier producto sin
                    -- una fila previa en ese almacen (ej. primera venta con VENTAS_SIN_STOCK
                    -- habilitado): el movimiento quedaba en llx_stock_mouvement pero el stock del
                    -- producto nunca bajaba. El upsert crea la fila si hace falta.
                    -- Bloquea los productos de la venta en orden de id ANTES del upsert de stock: evita el
                    -- deadlock entre el S del chequeo de la FK y el X de UPDATE llx_product (ADR 0004, regla 3).
                    SELECT GROUP_CONCAT(p.rowid ORDER BY p.rowid) INTO @v_productos_bloqueados FROM llx_product p WHERE p.rowid IN (SELECT idProduct FROM tmp_stock_agregado) ORDER BY p.rowid FOR UPDATE;
                    INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel)
                    SELECT idProduct, v_warehouse_id, -total_cant FROM tmp_stock_agregado
                    ON DUPLICATE KEY UPDATE reel = reel + VALUES(reel);
                    -- Recalcula el stock total denormalizado de llx_product (lo que leen listados/
                    -- busqueda de producto) - antes nunca se tocaba en este flujo.
                    UPDATE llx_product p
                    JOIN tmp_stock_agregado t ON t.idProduct = p.rowid
                    SET p.stock = (SELECT IFNULL(SUM(reel), 0) FROM llx_product_stock WHERE fk_product = p.rowid);
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_agregado;
                    DROP TEMPORARY TABLE IF EXISTS tmp_stock_lineas;
                END IF;
            END IF;
            CALL sp_pos_upsert_extrafields_factura(p_id_factura, v_tipo_fac_final, CAST(IFNULL(v_metodos_pago_final, p_metodos_pago) AS CHAR), p_efectivo, p_regreso, v_apertura, p_ref_local, p_fecha, v_status);
            CALL sp_pos_insertar_domicilio(p_id_factura, p_direccion_entrega, p_telefono_entrega, p_detalle_entrega, p_numero_bolsas, p_fk_tipo_domicilio, v_status);
            CALL sp_pos_insertar_coordenadas(p_id_factura, p_employee_id, IFNULL(p_from_app,0), p_lat, p_lng, v_status);
            IF v_modo = 'normal' AND v_es_venta_credito = 0 THEN
                CALL sp_pos_cerrar_factura(p_id_factura, p_employee_id, p_fecha, v_status);
            ELSEIF v_modo = 'normal' AND v_es_venta_credito = 1 THEN
                CALL sp_pos_cerrar_factura_credito(p_id_factura, p_cash_id, v_status);
            END IF;
            IF v_modo = 'normal' THEN
                CALL sp_pos_acumular_puntos_fidelizacion(p_id_factura, p_socid, p_total_ht + p_total_tva, v_status, v_message);
                IF v_status <> 1 THEN
                    ROLLBACK;
                    IF v_header_separado = 1 THEN
                        CALL sp_pos_ticket_liberar_numero_interna(p_id_factura, v_status_cleanup, v_message_cleanup);
                    END IF;
                    SET p_status = 2;
                    SET p_message = v_message;
                    SET p_id_factura = NULL;
                    LEAVE proc_body;
                END IF;
            END IF;
            IF v_modo = 'normal' AND v_tipo_fac_final IN ('1','2','3') THEN
                -- Si la contabilidad falla la factura y sus movimientos de inventario se
                -- guardan igual (el SP solo deshace lo contable); queda sin asientos y el
                -- error se devuelve en statusAsientos/messageAsientos y en la agenda.
                CALL sp_pos_generar_asientos_contables(p_id_factura, 'Validación de factura de cliente', p_employee_id, 0, 0, p_status_asientos, p_message_asientos);
            END IF;
            IF v_modo = 'normal' THEN
                UPDATE llx_facture_extrafields SET en_pedido = NULL, bloqueo_usuario = 0 WHERE fk_object = p_id_factura;
            ELSE
                UPDATE llx_facture_extrafields SET bloqueo_usuario = p_employee_id WHERE fk_object = p_id_factura;
            END IF;
            COMMIT;
            IF v_modo = 'normal' THEN
                CALL sp_pos_registrar_evento_factura(p_id_factura, p_socid, p_employee_id, 'AC_OTH_AUTO', 'AC_BILL_VALIDATE',
                    CONCAT('Factura ', IFNULL(p_ref, ''), ' validada'), NULL);
                IF IFNULL(p_status_asientos, 1) <> 1 THEN
                    CALL sp_pos_registrar_evento_factura(p_id_factura, p_socid, p_employee_id, 'AC_OTH', 'AC_OTH',
                        CONCAT('Factura ', IFNULL(p_ref, ''), ' guardada sin contabilizar'), p_message_asientos);
                END IF;
            END IF;
            SET p_status = 1;
            SET p_message = CONCAT('OK (modo=', v_modo, IF(v_es_venta_credito=1,',credito',''), ')');
            IF v_tipo_fac_final IN ('1','2') THEN
                IF IFNULL(p_numeracion_local,0) = 1 THEN
                    -- Sembrar primero el CUFE/QR locales (persisten aunque el
                    -- armado del JSON completo falle), luego armar el JSON
                    -- completo de una vez: armar_json_factura_interna reusa el
                    -- CUFE recien sembrado (no lo recalcula).
                    CALL sp_pos_dian_sembrar_numeracion_local(p_id_factura, v_tipo_fac_final, p_cufe_local, p_qr_local, p_fecha_factura_local, p_num_fac_local, p_consecutivo_local, p_resolucion_local, p_resolucion_numero_local, p_software_id_local, p_status_dian, p_message_dian, p_cufe_dian, p_qr_dian);
                END IF;
                CALL sp_pos_dian_armar_json_factura_interna(p_id_factura, 0, p_status_dian, p_message_dian, p_cufe_dian, p_qr_dian);
            END IF;
        END;
    END IF;
    -- Ademas del SELECT de siempre (para quien llama a este SP directamente), se deja el
    -- mismo resultado en una tabla temporal: MySQL no permite capturar el result set de un
    -- CALL anidado dentro de OTRO procedimiento (ni con OUT params sin modificar la firma, ni
    -- con un cursor sobre el CALL), asi que sp_pos_validar_factura_pos (el orquestador) lee
    -- esta tabla justo despues de llamar a este SP para poder ramificar segun el status.
    DROP TEMPORARY TABLE IF EXISTS tmp_resultado_crear_ticket_v1;
    CREATE TEMPORARY TABLE tmp_resultado_crear_ticket_v1 (
        idFactura INT, ref VARCHAR(30), totalHt DECIMAL(24,8), totalTva DECIMAL(24,8), totalTtc DECIMAL(24,8),
        esVentaCredito INT, idCouponFinal INT, status INT, message VARCHAR(500),
        statusAsientos INT, messageAsientos VARCHAR(500), statusDian INT, messageDian VARCHAR(255),
        cufeDian VARCHAR(300), qrDian TEXT
    );
    INSERT INTO tmp_resultado_crear_ticket_v1 VALUES (
        p_id_factura, p_ref, p_total_ht, p_total_tva, p_total_ttc, p_es_venta_credito, p_id_coupon_final,
        p_status, p_message, p_status_asientos, p_message_asientos, p_status_dian, p_message_dian, p_cufe_dian, p_qr_dian
    );

    SELECT p_id_factura AS idFactura, p_ref AS ref, p_total_ht AS totalHt, p_total_tva AS totalTva, p_total_ttc AS totalTtc, p_es_venta_credito AS esVentaCredito, p_id_coupon_final AS idCouponFinal, p_status AS status, p_message AS message, p_status_asientos AS statusAsientos, p_message_asientos AS messageAsientos, p_status_dian AS statusDian, p_message_dian AS messageDian, p_cufe_dian AS cufeDian, p_qr_dian AS qrDian;
END$$
DELIMITER ;
