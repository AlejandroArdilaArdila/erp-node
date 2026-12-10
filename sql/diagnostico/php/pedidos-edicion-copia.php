<?php
/**
 * Banco de pruebas (solo para copias): crear un pedido de venta y cambiar su cabecera como la
 * ficha de integros (custom/integros/src/commande/card.php), una operación por proceso, con la
 * foto de auditoría que toma su hook (ordercard / ordernote) antes del cambio; el motor de
 * integros guarda los cambios al terminar el script:
 *   crear          action=add                Commande::create (+ contacto CUSTOMER si contactid)
 *   fecha          action=setdate            Commande::set_date (00:00, solo borrador)
 *   entrega        action=setdate_livraison  Commande::setDeliveryDate
 *   disponibilidad action=setavailability    Commande::availability
 *   origen         action=setdemandreason    Commande::demand_reason
 *   condicion      action=setconditions      CommonObject::setPaymentTerms
 *   modo           action=setmode            CommonObject::setPaymentMethods
 *   refcliente     action=setref_client      Commande::set_ref_client
 *   notas          commande/note.php         CommonObject::update_note
 *
 *   COPIA=mercaboy_prueba_pedidos_php DOCUMENTOS=/tmp/.../documentos-prueba \
 *     ENTRADA='{"op":"crear","usuario":1,"cliente":5,"fecha":"2026-12-10"}' php83 pedidos-edicion-copia.php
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
$conf->global->MAIN_DISABLE_PDF_AUTOUPDATE = 1;

require_once DOL_DOCUMENT_ROOT.'/commande/class/commande.class.php';
require_once DOL_DOCUMENT_ROOT.'/core/class/extrafields.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/ventas_tabs_cambios.lib.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'orders', 'bills', 'agenda', 'other', 'errors'));

$falla = function ($msg) {
	echo json_encode(array('ok' => false, 'error' => strip_tags((string) $msg))), "\n";
	exit(0);
};
$error = function ($o) {
	return $o->error ?: implode(' ', (array) $o->errors);
};
/** 'AAAA-MM-DD' o 'AAAA-MM-DD HH:MM' → dol_mktime (hora del servidor, como la ficha). */
$fecha = function ($texto, $hora = 12) {
	$texto = (string) $texto;
	if ($texto === '') return '';
	$h = strlen($texto) >= 16 ? (int) substr($texto, 11, 2) : $hora;
	$m = strlen($texto) >= 16 ? (int) substr($texto, 14, 2) : 0;
	return dol_mktime($h, $m, 0, (int) substr($texto, 5, 2), (int) substr($texto, 8, 2), (int) substr($texto, 0, 4));
};
$salida = array('ok' => true);
$o = new Commande($db);
$extrafields = new ExtraFields($db);

if ($e['op'] === 'crear') {
	// card.php action=add sin origen
	if (empty($e['fecha'])) $falla('Fecha obligatoria');
	if ((int) ($e['cliente'] ?? 0) < 1) $falla('Cliente obligatorio');
	$o->socid = (int) $e['cliente'];
	$o->fetch_thirdparty();
	$db->begin();
	$o->date_commande = $fecha($e['fecha']);
	$o->note_private = $e['notaPrivada'] ?? '';
	$o->note_public = $e['notaPublica'] ?? '';
	$o->source = 0;
	$o->fk_project = 0;
	$o->ref_client = $e['refCliente'] ?? '';
	$o->model_pdf = getDolGlobalString('COMMANDE_ADDON_PDF');
	$o->cond_reglement_id = (int) ($e['condicionPago'] ?? 0);
	$o->deposit_percent = 0;
	$o->mode_reglement_id = (int) ($e['modoPago'] ?? 0);
	$o->fk_account = 0;
	$o->availability_id = (int) ($e['disponibilidad'] ?? 0);
	$o->demand_reason_id = (int) ($e['origen'] ?? 0);
	$o->delivery_date = $fecha($e['entrega'] ?? '', 0);
	$o->shipping_method_id = 0;
	$o->warehouse_id = 0;
	$o->fk_delivery_address = 0;
	$o->contact_id = (int) ($e['contacto'] ?? 0);
	$o->fk_incoterms = 0;
	$o->location_incoterms = '';
	$o->multicurrency_code = '';
	$o->multicurrency_tx = 0;
	// El formulario manda los campos adicionales visibles al crear (con su valor por defecto)
	$_POST = array();
	$extrafields->fetch_name_optionals_label($o->table_element);
	// Los selects visibles al crear llegan con su valor por defecto preseleccionado
	foreach (($extrafields->attributes[$o->table_element]['type'] ?? array()) as $k => $tipo) {
		$lista = (int) ($extrafields->attributes[$o->table_element]['list'][$k] ?? 0);
		$defecto = $extrafields->attributes[$o->table_element]['default'][$k] ?? null;
		if ($tipo === 'select' && in_array(abs($lista), array(1, 3)) && $defecto !== null && $defecto !== '') $_POST['options_'.$k] = $defecto;
	}
	foreach (($e['extras'] ?? array()) as $k => $v) $_POST['options_'.$k] = $v;
	if ($extrafields->setOptionalsFromPost(null, $o) < 0) { $db->rollback(); $falla('extrafields'); }
	$id = $o->create($user);
	if ($id <= 0) { $db->rollback(); $falla($error($o)); }
	if (!empty($e['contacto'])) {
		if ($o->add_contact((int) $e['contacto'], 'CUSTOMER', 'external') < 0) { $db->rollback(); $falla($error($o)); }
	}
	$db->commit();
	$salida['id'] = $id;
	$salida['ref'] = $o->ref;
} else {
	if ($o->fetch((int) $e['id']) <= 0) $falla('No existe');
	$o->fetch_thirdparty();
	// Hook de la ficha / de la pestaña Notas (plugin auditoria_modulos/ventas.php): foto de antes
	integrosVentasTabsAuditoria('pedido', $o->id, '', $e['op'] === 'notas' ? 'notas' : 'ficha', false, true);
	$op = $e['op'];
	if ($op === 'fecha') {
		$r = $o->set_date($user, $fecha($e['fecha'] ?? '', 0));
	} elseif ($op === 'entrega') {
		$r = $o->setDeliveryDate($user, $fecha($e['entrega'] ?? '', 0));
	} elseif ($op === 'disponibilidad') {
		$r = $o->availability((int) ($e['disponibilidad'] ?? 0));
	} elseif ($op === 'origen') {
		$r = $o->demand_reason((int) ($e['origen'] ?? 0));
	} elseif ($op === 'condicion') {
		$r = $o->setPaymentTerms((int) ($e['condicionPago'] ?? 0), 0);
	} elseif ($op === 'modo') {
		$r = $o->setPaymentMethods((int) ($e['modoPago'] ?? 0));
	} elseif ($op === 'refcliente') {
		$r = $o->set_ref_client($user, $e['refCliente'] ?? '');
	} elseif ($op === 'notas') {
		$r = 1;
		if (array_key_exists('notaPublica', $e) && $o->update_note($e['notaPublica'] ?? '', '_public') < 0) $r = -1;
		if ($r > 0 && array_key_exists('notaPrivada', $e) && $o->update_note($e['notaPrivada'] ?? '', '_private') < 0) $r = -1;
	} else {
		$falla('Operación desconocida');
	}
	if ($r < 0) $falla($error($o));
	if ($r === 0) $salida['sinCambio'] = true;
}
echo json_encode($salida), "\n";
