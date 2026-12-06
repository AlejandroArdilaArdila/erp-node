<?php
/**
 * Banco de pruebas (solo para copias): una operación de la ficha de facturas de proveedor de integros
 * (custom/integros/fourn/card.php) por proceso, con las mismas llamadas que la ficha:
 *   crear       action=add desde una orden (origin=order_supplier): cabecera, CIIU, almacén y
 *               centro de costos heredados, create() con el vínculo a la orden y addline() por cada
 *               línea elegida (en integros la cantidad es la pedida; aquí la que indique la entrada,
 *               para comparar con erp-node, que propone lo recibido sin facturar)
 *   ref         action=setref_supplier   update()
 *   etiqueta    action=setlabel          update()
 *   fecha       action=setdatef          date + vencimiento recalculado si tenía + update()
 *   vencimiento action=setdate_lim_reglement
 *   condicion   action=setconditions     setPaymentTerms + vencimiento + update()
 *   modo        action=setmode           setPaymentMethods
 *   cuenta      action=setbankaccount    setBankAccount
 *   notas       note.php                 update_note (pública y privada)
 *   borrar      action=confirm_delete    remisión liberada + asiento + delete()
 *   linea       action=addline           producto del catálogo (idprod_N, precio sin IVA e IVA del
 *               formulario) o línea libre; ajuste del precio unitario a TTC entero, retenciones
 *               y precio_unitario_anterior (etapa 2b)
 *   editarlinea action=updateline        updatePersonalizedline2 + retenciones (rang = posición)
 *   quitarlinea action=confirm_deleteline  deleteLine + line_order + personalized_update_price +
 *               retenciones, todo en una transacción
 *   retenciones action=recalcular_retenciones
 *
 *   COPIA=mercaboy_prueba_ffourn_php DOCUMENTOS=/tmp/.../documentos-prueba-ffourn \
 *     ENTRADA='{"op":"crear","usuario":1,"orden":12,...}' php83 facturas-proveedor-copia.php
 *
 * Imprime un JSON con el resultado. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
define('DOL_DATA_ROOT', $documentos);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "La carpeta de documentos no es la de prueba\n"); exit(1); }
// Sin PDF: erp-node no lo genera y el banco compara la base.
$conf->global->MAIN_DISABLE_PDF_AUTOUPDATE = 1;

require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.facture.class.php';
require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.commande.class.php';
require_once DOL_DOCUMENT_ROOT.'/core/class/extrafields.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/integros.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/centros_costos.lib.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'orders', 'agenda', 'other', 'errors', 'companies'));
// La auditoría de integros (auditoria_tabs.lib.php) toma el usuario de la sesión de la petición.
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;

$object = new FactureFournisseur($db);
$extrafields = new ExtraFields($db);
$extrafields->fetch_name_optionals_label($object->table_element);
$falla = function ($msg) use ($object) {
	echo json_encode(array('ok' => false, 'error' => $msg ?: ($object->error ?: implode(' ', (array) $object->errors)))), "\n";
	exit(0);
};
$fecha = function ($iso) {
	return dol_mktime(0, 0, 0, (int) substr($iso, 5, 2), (int) substr($iso, 8, 2), (int) substr($iso, 0, 4), 'tzserver');
};
$salida = array('ok' => true);

if ($e['op'] === 'notacredito') {
	// fourn/card.php action=add con type=2: cabecera, CIIU y, con factura de origen y
	// invoiceAvoirWithLines, copia de todas sus líneas negadas + update_price + retenciones.
	$db->begin();
	$object->socid = (int) $e['proveedor'];
	$extrafields->setOptionalsFromPost(null, $object);
	$object->array_options['options_ciiu_aplicado'] = resolverCiiuAplicado(getCiiuOpcionesTercero($db, $object->socid), '', (string) ($e['ciiu'] ?? ''));
	$object->ref_supplier = (string) $e['refProveedor'];
	$object->subtype = '';
	$object->label = (string) ($e['etiqueta'] ?? '');
	$object->libelle = $object->label;
	$object->date = $fecha($e['fecha']);
	$object->date_echeance = empty($e['vencimiento']) ? '' : $fecha($e['vencimiento']);
	$object->note_public = (string) ($e['notaPublica'] ?? '');
	$object->note_private = (string) ($e['notaPrivada'] ?? '');
	$object->cond_reglement_id = (string) ($e['condicionPago'] ?? '');
	$object->mode_reglement_id = (string) ($e['modoPago'] ?? '');
	$object->fk_account = (int) ($e['cuenta'] ?? 0);
	$object->vat_reverse_charge = 0;
	$object->fk_project = null;
	$object->fk_incoterms = 0;
	$object->location_incoterms = '';
	$object->multicurrency_code = '';
	$object->multicurrency_tx = 0.0;
	$object->transport_mode_id = 0;
	$sourceinvoice = (int) ($e['origen'] ?? 0);
	$object->fk_facture_source = $sourceinvoice > 0 ? $sourceinvoice : '';
	$object->type = FactureFournisseur::TYPE_CREDIT_NOTE;
	$id = $object->create($user);
	if ($id <= 0) { $db->rollback(); $falla(''); }
	if (!empty($e['conLineas'])) {
		require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/productos.lib.php';
		$facture_source = new FactureFournisseur($db);
		if ($facture_source->fetch($object->fk_facture_source) > 0) {
			$fk_parent_line = 0;
			foreach ($facture_source->lines as $line) {
				if (($line->product_type != 9 && empty($line->fk_parent_line)) || $line->product_type == 9) $fk_parent_line = 0;
				$line->fk_facture_fourn = $object->id;
				$line->fk_parent_line = $fk_parent_line;
				$line->subprice = -$line->subprice;
				$line->pa_ht = -$line->pa_ht;
				$line->total_ht = -$line->total_ht;
				$line->total_tva = -$line->total_tva;
				$line->total_ttc = -$line->total_ttc;
				$line->total_localtax1 = -$line->total_localtax1;
				$line->total_localtax2 = -$line->total_localtax2;
				foreach (['options_icui', 'options_ibua', 'options_icl', 'options_adv', 'options_impuesto_consumo', 'options_otros_impuestos'] as $taxKey) {
					if (isset($line->array_options[$taxKey]) && (float) $line->array_options[$taxKey] != 0) {
						$line->array_options[$taxKey] = -(float) $line->array_options[$taxKey];
					}
				}
				$result = $line->insert();
				$object->lines[] = $line;
				if ($result > 0 && $line->product_type == 9) $fk_parent_line = $result;
			}
			$object->update_price(1);
			$db->query("INSERT IGNORE INTO ".MAIN_DB_PREFIX."facture_fourn_extrafields (fk_object) VALUES (".((int) $object->id).")");
			$nc = new FactureFournisseur($db);
			$nc->fetch($object->id);
			$salida['retenciones'] = calcularRetencionesFactura($nc);
		}
	}
	$db->commit();
	$salida['id'] = $id;
} elseif ($e['op'] === 'crear') {
	// Sin 'orden': action=add sin origin (proveedor elegido en el formulario, sin líneas).
	$sinOrden = empty($e['orden']);
	$orden = new CommandeFournisseur($db);
	if (!$sinOrden) {
		if ($orden->fetch((int) $e['orden']) <= 0) $falla('Orden no encontrada');
		$orden->fetch_thirdparty();
		$orden->fetch_optionals();
	}
	$db->begin();
	$object->socid = $sinOrden ? (int) $e['proveedor'] : $orden->socid;
	// setOptionalsFromPost sin nada enviado: los extrafields de cabecera vacíos.
	$extrafields->setOptionalsFromPost(null, $object);
	$object->array_options['options_ciiu_aplicado'] = resolverCiiuAplicado(getCiiuOpcionesTercero($db, $object->socid), '', (string) ($e['ciiu'] ?? ''));
	if (isModEnabled('precios') && getDolGlobalInt('PRECIOS_COMPRA_POR_ALMACEN') && !$user->hasRight('integros', 'almacenes', 'cualquiera')) {
		$asignado = integrosGetAlmacenUsuario($user->id, $db);
		if (empty($asignado)) { $db->rollback(); $falla('Configura un almacén para tu usuario antes de crear facturas de compra.'); }
		$object->array_options['options_fk_almacen_compra'] = $asignado;
	}
	// El formulario desde la orden no pide almacén: se hereda abajo, antes de esta validación no.
	if (integrosCentrosCostoActivos()) {
		$cc = integrosCCDeDocumento($db, $object, 'compra', $user);
		$object->array_options['options_fk_centro_costos'] = $cc > 0 ? $cc : null;
	}
	$object->type = FactureFournisseur::TYPE_STANDARD;
	$object->subtype = 0;
	$object->ref_supplier = (string) $e['refProveedor'];
	$object->label = (string) ($e['etiqueta'] ?? '');
	$object->libelle = $object->label;
	$object->date = $fecha($e['fecha']);
	$object->date_echeance = empty($e['vencimiento']) ? '' : $fecha($e['vencimiento']);
	$object->note_public = (string) ($e['notaPublica'] ?? '');
	$object->note_private = (string) ($e['notaPrivada'] ?? '');
	$object->cond_reglement_id = (string) ($e['condicionPago'] ?? '');
	$object->mode_reglement_id = (string) ($e['modoPago'] ?? '');
	$object->fk_account = (int) ($e['cuenta'] ?? 0);
	$object->vat_reverse_charge = 0;
	$object->fk_project = !empty($orden->fk_project) ? $orden->fk_project : null;
	$object->fk_incoterms = 0;
	$object->location_incoterms = '';
	// Sin orden, el formulario no manda moneda (multimoneda apagada): GETPOST vacío y 0.
	$object->multicurrency_code = $sinOrden ? '' : $orden->multicurrency_code;
	$object->multicurrency_tx = $sinOrden ? 0.0 : $orden->multicurrency_tx;
	$object->transport_mode_id = 0;
	if (empty($object->date_echeance)) $object->date_echeance = $object->calculate_date_lim_reglement();
	$object->fetch_thirdparty();
	if (!$sinOrden) {
		$object->origin = 'order_supplier';
		$object->origin_id = $orden->id;
		$object->linkedObjectsIds['order_supplier'] = $orden->id;
	}
	if (isModEnabled('precios') && getDolGlobalInt('PRECIOS_COMPRA_POR_ALMACEN') && empty($object->array_options['options_fk_almacen_compra'])
		&& !empty($orden->array_options['options_fk_almacen_compra'])) {
		$object->array_options['options_fk_almacen_compra'] = $orden->array_options['options_fk_almacen_compra'];
	}
	if (!integrosCentrosCostoActivos() && getDolGlobalString('MAIN_INFO_COSTCENTER') == 1 && empty($object->array_options['options_fk_centro_costos'])
		&& !empty($orden->array_options['options_fk_centro_costos'])) {
		$object->array_options['options_fk_centro_costos'] = (int) $orden->array_options['options_fk_centro_costos'];
	}
	if (!GETPOST('ref_supplier') && $object->ref_supplier === '') { $db->rollback(); $falla('ref_supplier'); }
	$id = $object->create($user);
	if ($id <= 0) { $db->rollback(); $falla(''); }
	$cantidades = array();
	foreach ((array) ($e['lineas'] ?? array()) as $l) $cantidades[(int) $l['idLinea']] = $l['cantidad'];
	if (!$sinOrden) $orden->fetch_lines();
	foreach ((array) $orden->lines as $l) {
		if (!array_key_exists((int) $l->id, $cantidades)) continue;
		$desc = ($l->desc ? $l->desc : $l->product_label);
		if (method_exists($l, 'fetch_optionals')) $l->fetch_optionals();
		$object->special_code = $l->special_code;
		$res = $object->addline($desc, $l->subprice, $l->tva_tx, $l->localtax1_tx, $l->localtax2_tx, $cantidades[(int) $l->id],
			$l->fk_product, $l->remise_percent, $l->date_start, $l->date_end, 0, $l->info_bits, 'HT',
			($l->product_type ? $l->product_type : 0), $l->rang, 0, $l->array_options, $l->fk_unit, $l->id, 0,
			$l->ref_supplier, $l->special_code);
		if ($res < 0) { $db->rollback(); $falla(''); }
	}
	$db->commit();
	if (integrosCentrosCostoActivos()) {
		$cc = new FactureFournisseur($db);
		if ($cc->fetch($id) > 0) integrosSincronizarCCDocumento($db, $cc, 'compra', $user);
	}
	$salida['id'] = $id;
} else {
	if ($object->fetch((int) $e['id']) <= 0) $falla('Factura no encontrada');
	$object->fetch_thirdparty();
	// El hook de la ficha toma la foto de antes (auditoría al cerrar la petición).
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/factura_proveedor_tabs_cambios.lib.php';
	$accion = array('ref' => 'setref_supplier', 'etiqueta' => 'setlabel', 'fecha' => 'setdatef',
		'vencimiento' => 'setdate_lim_reglement', 'condicion' => 'setconditions', 'modo' => 'setmode',
		'cuenta' => 'setbankaccount', 'notas' => 'setnote_public', 'borrar' => 'confirm_delete',
		'linea' => 'addline', 'editarlinea' => 'updateline', 'quitarlinea' => 'confirm_deleteline',
		'retenciones' => 'recalcular_retenciones', 'ciiu' => 'update_extras', 'anularnota' => 'confirm_canceled', 'abandonar' => 'confirm_abandonar_fourn', 'reabrir' => 'confirm_reopen_fourn')[$e['op']] ?? '';
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/productos.lib.php';
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/price.lib.php';
	require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.product.class.php';
	$lineaPorRang = function ($rang) use ($db, $object) {
		$r = $db->query("SELECT rowid FROM ".MAIN_DB_PREFIX."facture_fourn_det WHERE fk_facture_fourn = ".((int) $object->id)." ORDER BY rang, rowid LIMIT 1 OFFSET ".((int) $rang - 1));
		$o = $r ? $db->fetch_object($r) : null;
		return $o ? (int) $o->rowid : 0;
	};
	$precioAnterior = function ($lineId, $idprod) use ($db, $object) {
		if ($idprod <= 0 || empty($object->socid)) return;
		$_p = MAIN_DB_PREFIX;
		$_res = $db->query("SELECT unitprice, tva_tx FROM {$_p}product_fournisseur_price WHERE fk_product = ".(int) $idprod
			." AND fk_soc = ".(int) $object->socid." ORDER BY datec DESC, rowid DESC LIMIT 1");
		if ($_res && ($_obj = $db->fetch_object($_res))) {
			$_pua = (float) $_obj->unitprice * (1 + (float) $_obj->tva_tx / 100);
			$db->query("INSERT INTO {$_p}facture_fourn_det_extrafields (fk_object, precio_unitario_anterior) VALUES ({$lineId}, {$_pua})"
				." ON DUPLICATE KEY UPDATE precio_unitario_anterior = {$_pua}");
		}
	};
	integrosFacturaProvTabsDesdeHook($object->id, $accion);
	if ($e['op'] === 'ref') {
		$object->ref_supplier = (string) $e['valor'];
		if ($object->update($user) < 0) $falla('');
	} elseif ($e['op'] === 'etiqueta') {
		$object->label = (string) $e['valor'];
		if ($object->update($user) < 0) $falla('');
	} elseif ($e['op'] === 'fecha') {
		$nueva = $fecha($e['valor']);
		$object->date = $nueva;
		if (!empty($object->date_echeance)) $object->date_echeance = $object->calculate_date_lim_reglement();
		if (!empty($object->date_echeance) && $object->date_echeance < $object->date) $object->date_echeance = $object->date;
		if ($object->update($user) < 0) $falla('');
	} elseif ($e['op'] === 'vencimiento') {
		$v = dol_mktime(12, 0, 0, (int) substr($e['valor'], 5, 2), (int) substr($e['valor'], 8, 2), (int) substr($e['valor'], 0, 4));
		$object->date_echeance = $v;
		if ($object->date_echeance < $object->date) $object->date_echeance = $object->date;
		if ($object->update($user) < 0) $falla('');
	} elseif ($e['op'] === 'condicion') {
		$object->cond_reglement_code = 0; // como la ficha: limpia la propiedad
		$object->cond_reglement_id = 0;
		$db->begin();
		$r = $object->setPaymentTerms((int) $e['valor']);
		if ($r < 0) { $db->rollback(); $falla(''); }
		$object->date_echeance = $object->calculate_date_lim_reglement();
		if ($object->date_echeance < $object->date) $object->date_echeance = $object->date;
		if ($object->update($user) < 0) { $db->rollback(); $falla(''); }
		$db->commit();
	} elseif ($e['op'] === 'modo') {
		if ($object->setPaymentMethods((int) $e['valor']) < 0) $falla('');
	} elseif ($e['op'] === 'cuenta') {
		if ($object->setBankAccount((int) $e['valor']) < 0) $falla('');
	} elseif ($e['op'] === 'notas') {
		if ($object->update_note((string) $e['publica'], '_public') < 0) $falla('');
		if ($object->update_note((string) $e['privada'], '_private') < 0) $falla('');
	} elseif ($e['op'] === 'borrar') {
		$db->begin();
		$r = $db->query("SELECT rowid FROM ".MAIN_DB_PREFIX."integros_remision_fourn WHERE fk_facture_fourn = ".((int) $object->id));
		while ($r && ($o = $db->fetch_object($r))) {
			$db->query("UPDATE ".MAIN_DB_PREFIX."integros_remision_fourn SET fk_statut = 1, fk_facture_fourn = NULL WHERE rowid = ".((int) $o->rowid));
		}
		$db->commit();
		require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/asientos_contables.services.php';
		$s = new AsientosContablesServices('supplier_invoice', 0, 0, '');
		$r = $s->eliminarMovimientoAnterior($object->id);
		if ($r['status'] != 1) $falla($r['msg']);
		if ($object->delete($user) <= 0) $falla('');
	} elseif ($e['op'] === 'linea') {
		// fourn/card.php action=addline (sin variantes, sin multimoneda, sin impuestos adicionales).
		$db->begin();
		$extrafields->fetch_name_optionals_label($object->table_element_line);
		$array_options = $extrafields->getOptionalsFromPost($object->table_element_line, '');
		$array_options['options_flete_linea'] = 0;
		$qty = price2num((string) $e['cantidad'], 'MS');
		$remise_percent = price2num((string) ($e['descuento'] ?? '0'));
		if (empty($remise_percent)) $remise_percent = 0;
		$tva_tx = (string) ($e['iva'] ?? '0');
		$price_ht = price2num((string) $e['precio'], 'MU', 2);
		$result = 0;
		if (!empty($e['producto'])) {
			$productsupplier = new ProductFournisseur($db);
			$idprod = (int) $e['producto'];
			$productsupplier->fetch($idprod);
			$productsupplier->get_buyprice(0, -1, $idprod, 'none', $object->thirdparty->id);
			require_once DOL_DOCUMENT_ROOT.'/custom/precios/lib/precios_almacen.lib.php';
			$_res = resolverLineaPrecioCompraPorAlmacen($idprod, $object->thirdparty->id, $user, (int) ($object->array_options['options_fk_almacen_compra'] ?? 0), $db);
			if ($_res['bloqueado']) { $db->rollback(); $falla($_res['mensaje']); }
			$desc = $productsupplier->description;
			$product_desc = (string) ($e['descripcion'] ?? '');
			if (trim($product_desc) == trim($desc) && getDolGlobalString('PRODUIT_AUTOFILL_DESC')) $product_desc = '';
			if (!empty($product_desc) && getDolGlobalString('MAIN_NO_CONCAT_DESCRIPTION')) $desc = $product_desc;
			if (!empty($product_desc) && trim($product_desc) != trim($desc)) $desc = dol_concatdesc($desc, $product_desc, '', getDolGlobalString('MAIN_CHANGE_ORDER_CONCAT_DESCRIPTION'));
			$tva_npr = 0;
			$type = $productsupplier->type;
			$pu = price2num($price_ht, 'MU');
			if (empty($pu)) $pu = 0;
			foreach (array('icui', 'ibua', 'icl', 'adv', 'impuesto_consumo', 'otros_impuestos') as $k) $array_options['options_'.$k] = 0;
			$val = validarIvaProductoPlantilla($idprod, getTipoFactura($object), (float) $tva_tx, getTipoContribuyente($object));
			if ($val['status'] != 1) { $db->rollback(); $falla($val['msg']); }
			$result = $object->addline($desc, $pu, $tva_tx, 0, 0, $qty, $idprod, $remise_percent, '', '', 0, $tva_npr, 'HT', $type,
				-1, 0, $array_options, $productsupplier->fk_unit, 0, 0, (string) $productsupplier->ref_supplier, 0);
			if ($result > 0) {
				$tva_rate_clean = (float) $tva_tx;
				$_factor = (!empty($remise_percent) && (float) $remise_percent > 0 && (float) $remise_percent < 100) ? (1 - ((float) $remise_percent / 100)) : null;
				$ttc_approx = (float) $pu * (1 + $tva_rate_clean / 100);
				$ttc_con_dto = ($_factor !== null) ? ($ttc_approx * $_factor) : $ttc_approx;
				$ttc_int = round($ttc_con_dto);
				$_tol = ($_factor !== null) ? max(0.006, (float) getDolGlobalString('PRECIOS_REDONDEO_TTC_MARGEN')) : 0.006;
				if ($ttc_int > 0 && abs($ttc_con_dto - $ttc_int) < $_tol) {
					$pu_ht_full = price2num((($_factor !== null) ? ($ttc_int / $_factor) : $ttc_int) / (1 + ($tva_rate_clean / 100)));
				} else {
					$pu_ht_full = price2num($pu);
				}
				if (price2num($pu_ht_full) != price2num($pu)) {
					$lt = getLocalTaxesFromRate($tva_tx, 0, $mysoc, $object->thirdparty);
					$tab = calcul_price_total($qty, $pu_ht_full, $remise_percent, $tva_rate_clean, 0, 0, 0, 'HT', $tva_npr, $type, $mysoc, $lt, 100, $object->multicurrency_tx, 0);
					$db->query("UPDATE ".MAIN_DB_PREFIX."facture_fourn_det SET pu_ht = ".price2num($pu_ht_full).", total_ht = ".price2num((float) $tab[0])
						.", tva = ".price2num((float) $tab[1]).", total_ttc = ".price2num((float) $tab[2]).", multicurrency_total_ht = ".price2num((float) $tab[16])
						.", multicurrency_total_tva = ".price2num((float) $tab[17]).", multicurrency_total_ttc = ".price2num((float) $tab[18])." WHERE rowid = ".intval($result));
					$object->update_price(1, 'auto', 0, $mysoc);
				}
			}
			$objectUpdate = new FactureFournisseur($db);
			$objectUpdate->fetch($object->id);
			$salida['retenciones'] = calcularRetencionesFactura($objectUpdate);
		} else {
			$tva_npr = 0;
			$type = (int) ($e['tipo'] ?? 0);
			$tva_tx = price2num($tva_tx);
			$pu_ht = price2num($price_ht, 'MU');
			if (!(string) ($e['descripcion'] ?? '')) { $db->rollback(); $falla('Descripción requerida'); }
			$result = $object->addline((string) $e['descripcion'], $pu_ht, $tva_tx, 0, 0, $qty, 0, $remise_percent, '', '', 0, $tva_npr, 'HT', $type, -1, 0, $array_options, null, 0, 0, '');
			if ($result > 0) {
				$tva_r2 = (float) $tva_tx;
				$pu_ht_r2 = price2num($pu_ht);
				if ((string) price2num($pu_ht_r2) === (string) price2num($pu_ht_r2, 'MU')) {
					$_f2 = (!empty($remise_percent) && (float) $remise_percent > 0 && (float) $remise_percent < 100) ? (1 - ((float) $remise_percent / 100)) : null;
					$ttc_a2 = (float) $pu_ht_r2 * (1 + $tva_r2 / 100);
					$ttc_c2 = ($_f2 !== null) ? ($ttc_a2 * $_f2) : $ttc_a2;
					$ttc_i2 = round($ttc_c2);
					$_tol2 = ($_f2 !== null) ? max(0.006, (float) getDolGlobalString('PRECIOS_REDONDEO_TTC_MARGEN')) : 0.006;
					if ($ttc_i2 > 0 && abs($ttc_c2 - $ttc_i2) < $_tol2) {
						$pu_ht_r2 = price2num((($_f2 !== null) ? ($ttc_i2 / $_f2) : $ttc_i2) / (1 + ($tva_r2 / 100)));
					}
				}
				if ((string) price2num($pu_ht_r2) !== (string) price2num($pu_ht_r2, 'MU')) {
					$db->query("UPDATE ".MAIN_DB_PREFIX."facture_fourn_det SET pu_ht = ".price2num($pu_ht_r2)." WHERE rowid = ".intval($result));
					$object->update_price(1, 'auto', 0, $mysoc);
				}
			}
		}
		if ($result <= 0) { $db->rollback(); $falla(''); }
		$precioAnterior((int) $result, (int) ($e['producto'] ?? 0));
		$db->commit();
		$salida['linea'] = (int) $result;
	} elseif ($e['op'] === 'editarlinea') {
		$db->begin();
		$lineid = $lineaPorRang((int) $e['linea']);
		$tva_tx = (string) ($e['iva'] ?? '0');
		$up = price2num((string) $e['precio'], '', 2);
		$remise_percent = price2num((string) ($e['descuento'] ?? '0'));
		$prodId = (int) ($e['producto'] ?? 0);
		if ($prodId > 0) {
			$prod = new Product($db);
			$prod->fetch($prodId);
			$label = $prod->description;
			if (trim((string) $e['descripcion']) != trim($label)) $label = (string) $e['descripcion'];
			$type = $prod->type;
		} else {
			$label = (string) $e['descripcion'];
			$type = (int) ($e['tipo'] ?? 0);
		}
		$extrafields->fetch_name_optionals_label($object->table_element_line);
		$array_options = $extrafields->getOptionalsFromPost($object->table_element_line);
		$array_options['options_flete_linea'] = 0;
		foreach (array('icui', 'ibua', 'icl', 'adv', 'impuesto_consumo', 'otros_impuestos') as $k) $array_options['options_'.$k] = 0;
		$result = updatePersonalizedline2($object, $lineid, $label, $up, $tva_tx, 0, 0, price2num((string) $e['cantidad'], 'MS'), $prodId,
			'HT', 0, $type, $remise_percent, 0, '', '', $array_options, null, 0, (string) ($e['refProveedor'] ?? ''));
		if ($result < 0) { $db->rollback(); $falla(''); }
		$objectUpdate = new FactureFournisseur($db);
		$objectUpdate->fetch($object->id);
		$r = calcularRetencionesFactura($objectUpdate);
		if ($r['status'] != 1) { $db->rollback(); $falla($r['msg']); }
		$precioAnterior($lineid, $prodId);
		$db->commit();
	} elseif ($e['op'] === 'quitarlinea') {
		$db->begin();
		$lineid = $lineaPorRang((int) $e['linea']);
		$result = $object->deleteLine($lineid);
		$error = '';
		if ($result > 0) {
			$object->line_order(true);
			$objectUpdate = new FactureFournisseur($db);
			$objectUpdate->fetch($object->id);
			if (personalized_update_price(1, 'auto', 0, $mysoc, $objectUpdate) <= 0) {
				$error = 'No se pudieron recalcular los totales de la factura.';
			} else {
				$r = calcularRetencionesFactura($objectUpdate);
				if ($r['status'] != 1) $error = $r['msg'] ?: 'No se pudieron recalcular las retenciones de la factura.';
			}
		} else {
			$error = 'Error al eliminar la línea';
		}
		if ($error !== '') {
			$db->rollback();
			while ((int) $db->transaction_opened > 0) $db->rollback();
			$falla($error);
		}
		$db->commit();
	} elseif ($e['op'] === 'anular') {
		// fourn/card.php action=confirm_anular_nc_fourn: integrosAnularFacturaFourn en una transacción.
		require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/anular_abandonar_factura_fourn.lib.php';
		$object->fetch($object->id);
		$db->begin();
		$r = integrosAnularFacturaFourn($db, $user, $object);
		if ($r['status'] != 1) { $db->rollback(); $falla($r['msg']); }
		$db->commit();
		$salida['nota'] = (int) $r['nc_id'];
	} elseif ($e['op'] === 'abandonar' || $e['op'] === 'reabrir') {
		// fourn/card.php confirm_abandonar_fourn / confirm_reopen_fourn en una transacción.
		require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/anular_abandonar_factura_fourn.lib.php';
		$object->fetch($object->id);
		$object->fetch_optionals();
		$db->begin();
		$avisos = array();
		$r = $e['op'] === 'abandonar'
			? integrosAbandonarFacturaFourn($db, $user, $object, (string) $e['motivo'], (string) ($e['comentario'] ?? ''), $avisos)
			: integrosReabrirFacturaFourn($db, $user, $object, $avisos);
		if ($r['status'] != 1) { $db->rollback(); $falla($r['msg']); }
		$db->commit();
		$salida['avisos'] = $avisos;
	} elseif ($e['op'] === 'anularnota') {
		// fourn/card.php action=confirm_canceled con una nota crédito (CASO 1 y lo común): egresos
		// activos, factura de origen anulada, mes cerrado, hoy abierto, pagos de Dolibarr, asiento
		// contrario de hoy, nota privada y setCanceled.
		require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/asientos_contables.services.php';
		require_once DOL_DOCUMENT_ROOT.'/libsIntegros/php/periodo_bloqueo.lib.php';
		$object->fetch($object->id);
		$id = (int) $object->id;
		$close_code = (string) $e['motivo'];
		$close_note = (string) ($e['comentario'] ?? '');
		$db->begin();
		$resEgNC = $db->query("SELECT ce.ref, ce.rowid FROM ".MAIN_DB_PREFIX."integros_comprobantes_egresos_detail ced
			INNER JOIN ".MAIN_DB_PREFIX."integros_comprobantes_egresos ce ON ce.rowid = ced.fk_egreso
			WHERE ced.fk_facture = ".$id." AND ce.estado != 20 GROUP BY ce.rowid");
		if ($resEgNC && $db->num_rows($resEgNC) > 0) {
			$egRefsNC = [];
			while ($o = $db->fetch_object($resEgNC)) $egRefsNC[] = $o->ref.' (ID:'.$o->rowid.')';
			$nota = "=== INTENTO DE ANULACIÓN BLOQUEADO ".dol_print_date(dol_now(), 'dayhour')." por ".$user->login.' (ID:'.$user->id.')'." ===\n";
			$nota .= "Motivo: La nota crédito tiene egreso(s) activos vinculados. Anúlelos antes de anular esta nota crédito.\n";
			$nota .= "[EGRESOS VINCULADOS AL MOMENTO DEL INTENTO]\n";
			foreach ($egRefsNC as $r) $nota .= "  - ".$r."\n";
			$nota .= "================================\n";
			$db->query("UPDATE ".MAIN_DB_PREFIX."facture_fourn SET note_private = '".$db->escape($nota.($object->note_private ?? ''))."' WHERE rowid = ".$id);
			$db->commit();
			$falla('No se puede anular la nota crédito: tiene egreso(s) vinculado(s) activos: '.implode(', ', $egRefsNC).'. Anúlelos primero. El intento quedó registrado en la nota privada.');
		}
		$docTypes = array('supplier_invoice', 'credit_note_supplier');
		if ($object->fk_facture_source > 0) {
			$o = $db->getRow("SELECT ref, fk_statut, close_code FROM ".MAIN_DB_PREFIX."facture_fourn WHERE rowid = ".((int) $object->fk_facture_source));
			if ($o && ((int) $o->fk_statut === 3 || in_array((string) $o->close_code, array('abandon', 'badsupplier'), true))) {
				$db->rollback();
				$falla('No se puede anular esta nota crédito: es la que reversa la factura anulada '.$o->ref.'. Si quedó mal, usa "Modificar" para corregirla.');
			}
		}
		if (integrosPeriodoAsientoCerrado($docTypes, $id)) {
			$m = integrosPeriodoValidarDocumento($docTypes, $id, 'anular esta nota crédito', null, 'fourn/confirm_canceled');
			$db->rollback();
			$falla($m ?: 'El mes de este documento está cerrado: no se puede anular.');
		}
		$hoy = dol_print_date(dol_now(), '%Y-%m-%d');
		if (integrosPeriodoBloqueado($hoy, 'credit_note_supplier')) {
			$db->rollback();
			$falla(integrosPeriodoMensaje($hoy, 'credit_note_supplier', 'anular este documento con fecha de hoy'));
		}
		$pagosInfo = [];
		$res = $db->query("SELECT p.ref, p.rowid, p.datep, pff.amount FROM ".MAIN_DB_PREFIX."paiementfourn_facturefourn pff
			INNER JOIN ".MAIN_DB_PREFIX."paiementfourn p ON p.rowid = pff.fk_paiementfourn WHERE pff.fk_facturefourn = ".$id);
		while ($res && ($o = $db->fetch_object($res))) {
			$pagosInfo[] = $o->ref.' (ID:'.$o->rowid.') - Monto: '.price($o->amount).' - Fecha: '.dol_print_date($db->jdate($o->datep), 'day');
		}
		$db->query("DELETE FROM ".MAIN_DB_PREFIX."paiementfourn_facturefourn WHERE fk_facturefourn = ".$id);
		$db->query("UPDATE ".MAIN_DB_PREFIX."facture_fourn SET paye = 0 WHERE rowid = ".$id);
		foreach ($docTypes as $dt) {
			$r = AsientosContablesServices::registrarAsientoContrario($dt, $id);
			if ($r['status'] != 1) { $db->rollback(); $falla($r['msg']); }
		}
		$nota = "=== NOTA CRÉDITO ANULADA ".dol_print_date(dol_now(), 'dayhour')." por ".$user->login.' (ID:'.$user->id.')'." ===\n";
		$nota .= "Motivo de cierre: ".$close_code.($close_note ? ' — '.$close_note : '')."\n";
		if ($pagosInfo) {
			$nota .= "[PAGOS DESVINCULADOS]\n";
			foreach ($pagosInfo as $p) $nota .= "  - ".$p."\n";
		} else {
			$nota .= "[SIN PAGOS VINCULADOS]\n";
		}
		$res = $db->query("SELECT ce.ref, ce.rowid FROM ".MAIN_DB_PREFIX."integros_comprobantes_egresos_detail ced
			INNER JOIN ".MAIN_DB_PREFIX."integros_comprobantes_egresos ce ON ce.rowid = ced.fk_egreso WHERE ced.fk_facture = ".$id." GROUP BY ce.rowid");
		if ($res && $db->num_rows($res) > 0) {
			$nota .= "[EGRESOS VINCULADOS DIRECTAMENTE A ESTE DOCUMENTO]\n";
			while ($o = $db->fetch_object($res)) $nota .= "  - ".$o->ref." (ID:".$o->rowid.")\n";
		}
		$nota .= "================================\n";
		$db->query("UPDATE ".MAIN_DB_PREFIX."facture_fourn SET note_private = '".$db->escape($nota.($object->note_private ?? ''))."' WHERE rowid = ".$id);
		if ($object->setCanceled($user, $close_code, $close_note) < 0) { $db->rollback(); $falla(''); }
		$db->commit();
	} elseif ($e['op'] === 'retenciones') {
		if ($object->status != FactureFournisseur::STATUS_DRAFT) $falla('Solo se pueden recalcular las retenciones de una factura en borrador.');
		$r = calcularRetencionesFactura($object);
		if ($r['status'] != 1) $falla($r['msg']);
	} elseif ($e['op'] === 'ciiu') {
		// fourn/card.php action=update_extras con attribute=ciiu_aplicado.
		$object->oldcopy = dol_clone($object, 2);
		$opciones = getCiiuOpcionesTercero($db, $object->socid);
		$c = trim((string) $e['valor']);
		if ($c === '' || $c === '-1') {
			$object->array_options['options_ciiu_aplicado'] = '';
		} elseif (isset($opciones[$c])) {
			$object->array_options['options_ciiu_aplicado'] = $c;
		} else {
			$falla('El código CIIU seleccionado no está asignado a este proveedor.');
		}
		if ($object->insertExtraFields('BILL_SUPPLIER_MODIFY') < 0) $falla($object->error);
		$r = calcularRetencionesFactura($object);
		if ($r['status'] != 1) $falla($r['msg']);
	} else {
		$falla('op desconocida');
	}
	$salida['id'] = $object->id;
}
echo json_encode($salida), "\n";
