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

if ($e['op'] === 'crear') {
	$orden = new CommandeFournisseur($db);
	if ($orden->fetch((int) $e['orden']) <= 0) $falla('Orden no encontrada');
	$orden->fetch_thirdparty();
	$orden->fetch_optionals();
	$db->begin();
	$object->socid = $orden->socid;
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
	$object->multicurrency_code = $orden->multicurrency_code;
	$object->multicurrency_tx = $orden->multicurrency_tx;
	$object->transport_mode_id = 0;
	if (empty($object->date_echeance)) $object->date_echeance = $object->calculate_date_lim_reglement();
	$object->fetch_thirdparty();
	$object->origin = 'order_supplier';
	$object->origin_id = $orden->id;
	$object->linkedObjectsIds['order_supplier'] = $orden->id;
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
	foreach ((array) $e['lineas'] as $l) $cantidades[(int) $l['idLinea']] = $l['cantidad'];
	$orden->fetch_lines();
	foreach ($orden->lines as $l) {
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
		'cuenta' => 'setbankaccount', 'notas' => 'setnote_public', 'borrar' => 'confirm_delete')[$e['op']] ?? '';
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
	} else {
		$falla('op desconocida');
	}
	$salida['id'] = $object->id;
}
echo json_encode($salida), "\n";
