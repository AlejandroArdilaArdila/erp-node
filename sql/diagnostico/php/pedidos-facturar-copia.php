<?php
/**
 * Banco de pruebas (solo para copias): «Crear factura» de la ficha de pedidos de integros
 * (custom/integros/src/commande/card.php action=validarCrearFactura, que exige condición y modo de
 * pago y lleva a custom/integros/src/ordenes/venta/confirmProducts.php action=confirmFactura con
 * las líneas elegidas). Reproduce las llamadas de confirmProducts.php sin validación de precios
 * (INTEGROS_VALIDACION_PRECIOS_ORDENES apagada, como en mercaboy) y la foto de auditoría del
 * pedido (pestaña facturar); el motor de integros guarda los cambios al terminar el script.
 *
 *   COPIA=mercaboy_prueba_... DOCUMENTOS=/tmp/.../documentos-prueba-... \
 *     ENTRADA='{"usuario":1,"id":12,"lineas":[3,4],"fecha":"10/12/2026"}' php83 pedidos-facturar-copia.php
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
require_once DOL_DOCUMENT_ROOT.'/compta/facture/class/facture.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/ventas_tabs_cambios.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/FactureIntegros.class.php';
require_once DOL_DOCUMENT_ROOT.'/core/class/extrafields.class.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'orders', 'bills', 'agenda', 'other', 'errors'));

$falla = function ($msg) {
	echo json_encode(array('ok' => false, 'error' => strip_tags((string) $msg)), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
};

if (($e['op'] ?? '') === 'sembrar') {
	// Pedido validado para facturar: dos productos, el primero repetido con el mismo precio, una línea
	// libre con descuento, una con descuento de integros, y un contacto «Cliente».
	require_once DOL_DOCUMENT_ROOT.'/product/class/product.class.php';
	require_once DOL_DOCUMENT_ROOT.'/contact/class/contact.class.php';
	$cliente = (int) $e['cliente'];
	$productos = array();
	$r = $db->query("SELECT rowid FROM ".MAIN_DB_PREFIX."product WHERE tosell = 1 AND price > 0 ORDER BY rowid LIMIT 2");
	while ($o = $db->fetch_object($r)) $productos[] = (int) $o->rowid;
	$db->begin();
	$c = new Commande($db);
	$c->socid = $cliente;
	$c->date = dol_now();
	$c->date_commande = dol_now();
	$c->ref_client = 'OC-FACTURAR';
	$c->cond_reglement_id = (int) $e['condicion'];
	$c->mode_reglement_id = (int) $e['modo'];
	if ($c->create($user) <= 0) $falla('create: '.$c->error);
	$p0 = new Product($db); $p0->fetch($productos[0]);
	$p1 = new Product($db); $p1->fetch($productos[1]);
	$c->addline($p0->label, $p0->price, 2, $p0->tva_tx, 0, 0, $p0->id, 0);
	$c->addline($p1->label, $p1->price, 3, $p1->tva_tx, 0, 0, $p1->id, 0);
	$c->addline($p0->label, $p0->price, 1, $p0->tva_tx, 0, 0, $p0->id, 0);
	$c->addline('Servicio de instalación', 12345.678, 1.5, 19, 0, 0, 0, 10, 0, 0, 'HT', 0, '', '', 1);
	$c->addline($p1->label, $p1->price, 1, $p1->tva_tx, 0, 0, $p1->id, 5, 0, 0, 'HT', 0, '', '', 0, -1, 0, 0, 0, 0, '', array('options_tipo_descuento' => '1', 'options_monto_descuento' => 510));
	$ct = new Contact($db);
	$ct->socid = $cliente; $ct->lastname = 'Compras'; $ct->firstname = 'Ana'; $ct->statut = 1;
	if ($ct->create($user) <= 0) $falla('contacto: '.$ct->error);
	$c->add_contact($ct->id, 'CUSTOMER', 'external');
	$c->fetch($c->id);
	if ($c->valid($user, 0) <= 0) $falla('valid: '.$c->error);
	$db->commit();
	$c->fetch($c->id);
	$lineas = array();
	foreach ($c->lines as $l) $lineas[] = (int) $l->id;
	echo json_encode(array('ok' => true, 'id' => (int) $c->id, 'ref' => $c->ref, 'lineas' => $lineas)), "\n";
	exit(0);
}

// ---- card.php validarCrearFactura
$object = new Commande($db);
if ($object->fetch((int) $e['id']) <= 0) $falla('No existe');
$object->fetch_thirdparty();
$errores = array();
$cond_reglement = !empty($object->cond_reglement_id) ? $object->cond_reglement_id : $object->thirdparty->cond_reglement_id;
if (empty($cond_reglement)) $errores[] = $langs->trans('ErrorFieldRequired', $langs->transnoentitiesnoconv('PaymentConditionsShort'));
$mode_reglement = !empty($object->mode_reglement_id) ? $object->mode_reglement_id : $object->thirdparty->mode_reglement_id;
if (empty($mode_reglement)) $errores[] = $langs->trans('ErrorFieldRequired', $langs->transnoentitiesnoconv('PaymentMode'));
$contactid = 0;
$contacts = $object->liste_contact(-1, 'external');
if (is_array($contacts)) foreach ($contacts as $contact) if ($contact['code'] == 'CUSTOMER') { $contactid = $contact['id']; break; }
if (!empty($errores)) $falla(implode(' ', $errores));

// ---- confirmProducts.php confirmFactura
$cliente = $object->socid;
$ids = array((int) $object->id);
$fecha = $e['fecha'] ?? dol_print_date(dol_now(), '%d/%m/%Y');
$terminosPago = $cond_reglement;
$metodoPago = $mode_reglement;
$idsProductos = array_filter(array_map('intval', (array) $e['lineas']));
$contacto = $contactid;
foreach ($ids as $idOrdenAuditoria) integrosVentasTabsAuditoria('pedido', (int) $idOrdenAuditoria, '', 'facturar', false, true);

$productos = array();
$error = 0;
$res = $db->query("SELECT * FROM ".MAIN_DB_PREFIX."commandedet WHERE rowid IN (".implode(',', $idsProductos).")");
$db->begin();
if ($res) {
	while ($obj = $db->fetch_object($res)) {
		$obj->subprice_orden = $obj->subprice;
		$obj->multicurrency_subprice_orden = $obj->multicurrency_subprice;
		$productos[$obj->rowid] = $obj;
	}
	$resExt = $db->query("SELECT fk_object, tipo_descuento, monto_descuento FROM ".MAIN_DB_PREFIX."commandedet_extrafields WHERE fk_object IN (".implode(',', array_keys($productos)).")");
	if ($resExt) while ($objExt = $db->fetch_object($resExt)) {
		if (isset($productos[$objExt->fk_object])) {
			$productos[$objExt->fk_object]->tipo_descuento = $objExt->tipo_descuento;
			$productos[$objExt->fk_object]->monto_descuento = (float) $objExt->monto_descuento;
		}
	}
	$productosConsolidados = array();
	foreach ($productos as $rowid => $producto) {
		$fkProduct = $producto->fk_product;
		$precioUnitario = number_format(floatval($producto->subprice), 8, '.', '');
		$clave = $fkProduct.'_'.$precioUnitario;
		if (!isset($productosConsolidados[$clave])) {
			$productosConsolidados[$clave] = clone $producto;
			$productosConsolidados[$clave]->rowids_agrupados = array($producto->rowid);
		} else {
			$productosConsolidados[$clave]->rowids_agrupados[] = $producto->rowid;
			$productosConsolidados[$clave]->qty = floatval($productosConsolidados[$clave]->qty) + floatval($producto->qty);
		}
	}
	$productos = array_values($productosConsolidados);
} else {
	$error++;
}
$factura = new FactureIntegros($db);
$factura->array_options['tipo_fac'] = '1';
$factura->type = 0;
$factura->socid = $cliente;
$factura->fk_soc = $cliente;
$factura->cond_reglement_id = $terminosPago;
$factura->mode_reglement_id = $metodoPago;
$factura->note_private = '';
$factura->note_public = '';
$factura->fk_facture_source = 0;
list($dia, $mes, $anio) = explode('/', $fecha);
$factura->date = dol_mktime(0, 0, 0, $mes, $dia, $anio);
$todosLosRowids = array();
foreach ($productos as $p) {
	$line = new FactureLigne($db);
	$line->desc = $p->description;
	$line->qty = $p->qty;
	$line->subprice = $p->subprice;
	$line->remise_percent = $p->remise_percent ?? 0;
	$line->array_options['options_tipo_descuento'] = $p->tipo_descuento ?? '0';
	$line->array_options['options_monto_descuento'] = $p->monto_descuento ?? 0;
	$line->fk_product = $p->fk_product;
	$line->tva_tx = $p->tva_tx;
	$line->localtax1_tx = $p->localtax1_tx;
	$line->localtax2_tx = $p->localtax2_tx;
	$line->origin = 'commandedet';
	$line->origin_id = $p->rowid;
	$factura->lines[] = $line;
	foreach ($p->rowids_agrupados as $rid) $todosLosRowids[] = intval($rid);
}
$todosLosRowids = array_unique(array_merge($todosLosRowids, array_values($idsProductos)));
if ($error) { $db->rollback(); $falla('Error previo'); }
$result = $factura->create($user);
if ($result <= 0) {
	$err = $factura->error.' '.implode(' | ', (array) $factura->errors);
	$db->rollback();
	$falla($err);
}
if (!empty($contacto)) {
	$factura->add_contact((int) $contacto, 'BILLING', 'external');
	$factura->array_options['options_contacto'] = (int) $contacto;
	$factura->insertExtraFields();
}
foreach ($ids as $value) $factura->add_object_linked('order', $value);
$existentes = array();
$resVerify = $db->query("SELECT fk_object FROM ".MAIN_DB_PREFIX."commandedet_extrafields WHERE fk_object IN (".implode(',', $todosLosRowids).")");
while ($row = $db->fetch_object($resVerify)) $existentes[] = $row->fk_object;
foreach ($todosLosRowids as $idProducto) {
	if (in_array($idProducto, $existentes)) {
		$db->query("UPDATE ".MAIN_DB_PREFIX."commandedet_extrafields SET status = 1, fk_facture = ".$result." WHERE fk_object = ".$idProducto);
	} else {
		$db->query("INSERT INTO ".MAIN_DB_PREFIX."commandedet_extrafields (tms, fk_object, import_key, status, fk_facture) VALUES (NOW(), ".$idProducto.", NULL, 1, ".$result.")");
	}
}
$db->commit();
$f = new Facture($db);
$f->fetch($result);
echo json_encode(array('ok' => true, 'id' => (int) $result, 'ref' => $f->ref), JSON_UNESCAPED_UNICODE), "\n";
