<?php
/**
 * Banco de pruebas (solo para copias): crea pedidos de venta con la clase Commande de Dolibarr en
 * todos los estados y devuelve lo que muestra su ficha (commande/card.php) para compararlo con
 * erp-node (PedidosWebService). Escenario:
 *   borrador   2 productos + 1 línea libre con descuento
 *   validado   ref. del cliente, entrega, condición y modo de pago, notas
 *   facturado  validado + classifyBilled + vínculo a una factura existente
 *   entregado  validado + cloture
 *   anulado    validado + cancel
 *   presupuesto validado + vínculo desde un presupuesto existente (propal → commande)
 *
 *   COPIA=mercaboy_prueba_pedidos ENTRADA='{"usuario":1}' php83 pedidos-copia.php
 *
 * Imprime un JSON. Nunca usar con la base real.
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
$conf->global->MAIN_DISABLE_PDF_AUTOUPDATE = 1;
require_once DOL_DOCUMENT_ROOT.'/commande/class/commande.class.php';
require_once DOL_DOCUMENT_ROOT.'/product/class/product.class.php';

$user = new User($db);
$user->fetch((int) ($e['usuario'] ?? 1));
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'orders', 'bills'));

function uno($db, $sql) {
	$r = $db->query($sql);
	$o = $r ? $db->fetch_object($r) : null;
	return $o;
}
$cliente = (int) uno($db, "SELECT MIN(rowid) AS id FROM ".MAIN_DB_PREFIX."societe WHERE client IN (1, 3) AND status = 1")->id;
$productos = array();
$r = $db->query("SELECT rowid FROM ".MAIN_DB_PREFIX."product WHERE tosell = 1 AND price > 0 ORDER BY rowid LIMIT 2");
while ($o = $db->fetch_object($r)) $productos[] = (int) $o->rowid;
$factura = uno($db, "SELECT MIN(rowid) AS id FROM ".MAIN_DB_PREFIX."facture WHERE fk_statut > 0");
$presupuesto = uno($db, "SELECT MIN(rowid) AS id FROM ".MAIN_DB_PREFIX."propal");
$condicion = uno($db, "SELECT MIN(rowid) AS id FROM ".MAIN_DB_PREFIX."c_payment_term WHERE active = 1");
$modo = uno($db, "SELECT MIN(id) AS id FROM ".MAIN_DB_PREFIX."c_paiement WHERE active = 1");

function nuevo($db, $user, $cliente, $productos, $conLibre = false) {
	$c = new Commande($db);
	$c->socid = $cliente;
	$c->date = dol_now();
	$c->date_commande = dol_now();
	if ($c->create($user) <= 0) throw new Exception('create: '.$c->error.' '.implode(',', $c->errors));
	foreach ($productos as $i => $p) {
		$prod = new Product($db);
		$prod->fetch($p);
		$r = $c->addline($prod->label, $prod->price, 2 + $i, $prod->tva_tx, 0, 0, $p, 0);
		if ($r <= 0) throw new Exception('addline: '.$c->error);
	}
	if ($conLibre) {
		$r = $c->addline('Servicio de instalación', 12345.678, 1.5, 19, 0, 0, 0, 10, 0, 0, 'HT', 0, '', '', 1);
		if ($r <= 0) throw new Exception('addline libre: '.$c->error);
	}
	$c->fetch($c->id);
	return $c;
}
function validar($c, $user) {
	if ($c->valid($user, 0) <= 0) throw new Exception('valid: '.$c->error.' '.implode(',', $c->errors));
	$c->fetch($c->id);
}

$creados = array();
$db->begin();
try {
	$b = nuevo($db, $user, $cliente, $productos, true);
	$creados['borrador'] = $b->id;

	$v = nuevo($db, $user, $cliente, $productos);
	$v->set_ref_client($user, 'OC-PRUEBA-7');
	$v->setDeliveryDate($user, dol_mktime(0, 0, 0, 12, 24, 2026));
	if ($condicion && $condicion->id) $v->setPaymentTerms((int) $condicion->id);
	if ($modo && $modo->id) $v->setPaymentMethods((int) $modo->id);
	$v->update_note('Nota para el cliente', '_public');
	$v->update_note("Nota interna\nsegunda línea", '_private');
	validar($v, $user);
	$creados['validado'] = $v->id;

	$f = nuevo($db, $user, $cliente, array($productos[0]));
	validar($f, $user);
	if ($factura && $factura->id) $f->add_object_linked('facture', (int) $factura->id);
	$f->classifyBilled($user);
	$creados['facturado'] = $f->id;

	$en = nuevo($db, $user, $cliente, array($productos[1]));
	validar($en, $user);
	if ($en->cloture($user, 0, 0) <= 0) throw new Exception('cloture: '.$en->error);
	$creados['entregado'] = $en->id;

	$an = nuevo($db, $user, $cliente, $productos);
	validar($an, $user);
	if ($an->cancel($user, -1) <= 0) throw new Exception('cancel: '.$an->error);
	$creados['anulado'] = $an->id;

	if ($presupuesto && $presupuesto->id) {
		$pr = nuevo($db, $user, $cliente, array($productos[0]));
		$pr->add_object_linked('propal', (int) $presupuesto->id);
		validar($pr, $user);
		$creados['presupuesto'] = $pr->id;
	}
	$db->commit();
} catch (Exception $ex) {
	$db->rollback();
	fwrite(STDERR, $ex->getMessage()."\n");
	exit(1);
}

$salida = array();
foreach ($creados as $caso => $id) {
	$c = new Commande($db);
	$c->fetch($id);
	$c->fetchObjectLinked();
	$lineas = array();
	foreach ($c->lines as $l) {
		$lineas[] = array(
			'idProducto' => $l->fk_product ? (int) $l->fk_product : null,
			'cantidad' => (string) $l->qty,
			'precio' => (string) $l->subprice,
			'descuento' => (string) $l->remise_percent,
			'iva' => (string) $l->tva_tx,
			'totalSinIva' => price2num($l->total_ht, 'MT'),
			'totalIva' => price2num($l->total_tva, 'MT'),
			'total' => price2num($l->total_ttc, 'MT'),
		);
	}
	$salida[$caso] = array(
		'id' => (int) $c->id,
		'ref' => $c->ref,
		'estado' => (int) $c->statut,
		'facturado' => (int) $c->billed,
		'etiqueta' => html_entity_decode(strip_tags($c->getLibStatut(1)), ENT_QUOTES, 'UTF-8'),
		'refCliente' => $c->ref_client,
		'entrega' => $c->delivery_date ? dol_print_date($c->delivery_date, '%Y-%m-%d') : null,
		'condicionPago' => $c->cond_reglement_id ? (int) $c->cond_reglement_id : null,
		'modoPago' => $c->mode_reglement_id ? (int) $c->mode_reglement_id : null,
		'notaPublica' => $c->note_public ?: null,
		'notaPrivada' => $c->note_private ?: null,
		'totalSinIva' => price2num($c->total_ht, 'MT'),
		'iva' => price2num($c->total_tva, 'MT'),
		'total' => price2num($c->total_ttc, 'MT'),
		'lineas' => $lineas,
		'facturas' => array_map('intval', array_values($c->linkedObjectsIds['facture'] ?? array())),
		'presupuestos' => array_map('intval', array_values($c->linkedObjectsIds['propal'] ?? array())),
	);
}
echo json_encode(array('cliente' => $cliente, 'pedidos' => $salida), JSON_UNESCAPED_UNICODE);
