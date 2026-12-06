<?php
/**
 * Banco de pruebas (solo para copias): validar una factura de proveedor como la ficha de integros
 * (custom/integros/fourn/card.php, action=confirm_valid), con las mismas llamadas y en el mismo
 * orden: centro de costos, estado, IVA contra la plantilla, activos fijos, datos del tercero,
 * flete, validate() (consecutivo y triggers de BILL_SUPPLIER_VALIDATE: agenda, EWM, integros y
 * Precios), personalized_update_price, configuración de retención, retenciones y el asiento
 * contable (createAsientosContables2; la nota crédito con credit_note_supplier y el tipo 5). La
 * cuenta de cobro (documento soporte) con la resolución de ENTRADA.resolucion (getNextRefCC), el
 * tipo de documento 3 y SEND_FACTURE_DIAN por el procedimiento (GENERAR_JSON_SP = SP); sin los
 * cruces de la factura abandonada.
 *
 *   COPIA=mercaboy_prueba_validar_php DOCUMENTOS=/tmp/.../documentos-prueba-validar \
 *     ENTRADA='{"usuario":1,"id":123}' php83 validar-factura-proveedor-copia.php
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

require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.facture.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/integros.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/productos.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/price.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/centros_costos.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/movimientos_error.services.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/asientos_contables.services.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'orders', 'agenda', 'other', 'errors', 'companies', 'stocks'));
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;

$falla = function ($msg) {
	echo json_encode(array('ok' => false, 'error' => strip_tags((string) $msg))), "\n";
	exit(0);
};

$id = (int) $e['id'];
$object = new FactureFournisseur($db);
$object->fetch($id);
$object->fetch_thirdparty();
if (integrosSincronizarCCDocumento($db, $object, 'compra', $user) !== null) {
	$object->fetch($id);
}
if ($object->status != FactureFournisseur::STATUS_DRAFT) $falla('La solicitud ya se encuentra validada');

$iva = validarIvaPlantillaLineasFactura($object);
if ($iva['status'] != 1) $falla($iva['msg']);

// Activos fijos: integros los pasa a "en uso" aquí, antes de las demás revisiones.
$res = $db->query("SELECT ffd.rowid, ffde.fk_activo_fijo FROM llx_facture_fourn_det AS ffd
	LEFT JOIN llx_facture_fourn_det_extrafields AS ffde ON ffd.rowid = ffde.fk_object WHERE ffd.fk_facture_fourn = ".$id);
while ($obj = $db->fetch_object($res)) {
	if (!is_null($obj->fk_activo_fijo)) {
		$db->query("UPDATE llx_integros_activosfijos SET `estado` = '3' WHERE rowid = ".$obj->fk_activo_fijo);
	}
}

if (integrosDebePedirBodegaAlValidarCompra()) $falla('La configuración pide bodega al validar');

$validador = new MovimientosErrorServices('supplier_invoice', 1, 0);
$tercero = $validador->validInfoTercero($object);
if ($tercero['status'] != 1) $falla($tercero['msg']);
$avisos = array_map('strip_tags', (array) $tercero['warnings']);

$fleteGeneral = isset($object->array_options['options_flete']) ? (float) $object->array_options['options_flete'] : 0;
if ($fleteGeneral > 0) {
	$r = $db->query('SELECT COALESCE(SUM(ffde.flete_linea), 0) AS suma_flete FROM '.MAIN_DB_PREFIX.'facture_fourn_det ffd'
		.' LEFT JOIN '.MAIN_DB_PREFIX.'facture_fourn_det_extrafields ffde ON ffde.fk_object = ffd.rowid WHERE ffd.fk_facture_fourn = '.$id);
	$o = $db->fetch_object($r);
	$diff = round($fleteGeneral - ($o ? (float) $o->suma_flete : 0), 2);
	if ($diff !== 0.0) $falla($diff > 0 ? 'Distribución de flete incompleta' : 'Distribución de flete excede el total');
}
$esCC = intval($object->array_options['options_cuenta_cobro'] ?? 0) == 1;
$resolucionId = (int) ($e['resolucion'] ?? 0);
if ($esCC && $resolucionId <= 0) $falla('Debe seleccionar la resolución de documento soporte a utilizar para validar la cuenta de cobro.');

$db->begin();
try {
	if ($esCC) {
		$numref = getNextRefCC(1, $object->type, $resolucionId);
		if (!is_string($numref) || $numref === '') {
			throw new Exception('No hay una resolución de documento soporte activa y vigente para asignar el consecutivo. Configure una en Facturación electrónica > Documento soporte.');
		}
		if (substr($object->ref, 1, 4) == 'PROV') $object->ref = $numref;
	}
	$result = $object->validate($user, '', 0, 0);
	if ($result < 0) throw new Exception($object->error ?: implode(' ', (array) $object->errors) ?: 'Error al validar la factura');
	if ($result == 0) throw new Exception('La factura no estaba en borrador');

	$objectUpdate = new FactureFournisseur($db);
	$objectUpdate->fetch($object->id);
	if (personalized_update_price(1, 'auto', 0, $mysoc, $objectUpdate) <= 0) {
		throw new Exception('No se pudieron recalcular los totales de la factura.');
	}
	$ret = validarConfiguracionRetencionProductos($objectUpdate, getTipoFactura($objectUpdate));
	if ($ret['status'] != 1) throw new Exception($ret['msg']);
	$r = calcularRetencionesFactura($objectUpdate);
	if ($r['status'] != 1) throw new Exception($r['msg'] ?: 'Error al calcular retenciones');
	$tercero = new Societe($db);
	$tercero->fetch($objectUpdate->socid);
	$clasif = (int) $tercero->array_options['options_clasificacion_tributaria'];
	// Nota crédito (type 2): credit_note_supplier con el tipo de documento 5, como la ficha.
	$esNota = (int) $objectUpdate->type === FactureFournisseur::TYPE_CREDIT_NOTE;
	$idDoc = $esCC ? ($esNota ? 12 : 3) : ($esNota ? 5 : 1);
	$asientos = new AsientosContablesServices($esNota ? 'credit_note_supplier' : 'supplier_invoice', $idDoc, $clasif, $objectUpdate->mode_reglement_id, 'Validación de factura de proveedor');
	$res = $asientos->createAsientosContables2($id);
	if ($res['status'] == 0) {
		$msg = $res['msg'] ?: 'Error al crear asientos contables';
		if (!empty($res['valores'])) $msg .= ' '.$res['valores'];
		throw new Exception($msg);
	}
	if ($esCC) {
		// SEND_FACTURE_DIAN → generarJsonDianSP (con status distinto de 1 la ficha deshace todo).
		$sp = $esNota ? 'sp_pos_dian_armar_json_nc_cuenta_cobro_interna' : 'sp_pos_dian_armar_json_cuenta_cobro_interna';
		if (!$db->query("CALL ".$sp."(".$id.", true, @s, @m, @c, @q)")) throw new Exception('Error al ejecutar '.$sp.': '.$db->lasterror());
		$o = $db->fetch_object($db->query('SELECT @s AS s, @m AS m'));
		if ((int) $o->s != 1) throw new Exception('La factura no pudo ser registrada en la DIAN. Intente nuevamente. ('.$o->m.')');
	}
	$db->commit();
} catch (Throwable $ex) {
	$db->rollback();
	$falla($ex->getMessage());
}
$object->fetch($id);
// Nota de anulación: integrosAnulacionNCCruzar (cruce con la factura por lo pendiente).
$cruce = null;
if ((int) $object->type === FactureFournisseur::TYPE_CREDIT_NOTE) {
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/anular_abandonar_factura_fourn.lib.php';
	$db->begin();
	$cruce = integrosAnulacionNCCruzar($db, $user, $object);
	if ($cruce !== null && ($cruce['status'] ?? 0) != 1) $db->rollback(); else $db->commit();
	$object->fetch($id);
}
echo json_encode(array('ok' => true, 'ref' => $object->ref, 'avisos' => $avisos, 'cruce' => $cruce ? strip_tags((string) $cruce['msg']) : null)), "\n";
