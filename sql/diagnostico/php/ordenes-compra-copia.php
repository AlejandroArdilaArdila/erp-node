<?php
/**
 * Banco de pruebas (solo para copias): una operación de la ficha de órdenes de compra de integros
 * (custom/integros/fourn/commande/card.php) por proceso, con las mismas llamadas a
 * CommandeFournisseurIntegros que la ficha:
 *   crear     action=add            create() + extrafield fk_almacen_compra
 *   linea     action=addline        producto predefinido: get_buyprice + get_default_tva + addline
 *   editar    action=updateline     updateline (precio HT o TTC, como la ficha)
 *   quitar    action=confirm_deleteline  deleteLine + line_order
 *   validar   action=confirm_valid  date_commande = ahora + valid
 *   aprobar   action=confirm_approve  approve (sin bodega: stock al aprobar apagado)
 *   rechazar  action=confirm_refuse refuse_note + refuse
 *   borrador  action=reopen         setStatus(0) + billed = 0 + sin aprobaciones
 *   borrar    action=confirm_delete delete
 * Etapa 3:
 *   pedir     action=confirm_commande commande(fecha, método, GETPOSTINT('comment'))
 *   cancelar  action=confirm_cancel  cancel_note + cancel
 *   reabrir   action=reopen          setStatus(anterior) + billed = 0
 *   recibir   dispatch.php del núcleo action=dispatch: dispatchProduct por línea (precio con el
 *             descuento, como el formulario) + calcAndSetStatusDispatch(cerrar)
 *   deshacer  dispatch.php action=confirm_deleteline: delete + livraison si mueve stock
 *   clasificar action=livraison      Livraison(fecha, tot|par|nev|can, comentario)
 *   facturada action=classifybilled  classifyBilled
 *
 *   COPIA=mercaboy_prueba_ocompra_php DOCUMENTOS=/tmp/.../documentos-prueba-ocompra \
 *     ENTRADA='{"op":"crear","usuario":1,"proveedor":136,...}' php83 ordenes-compra-copia.php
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

require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.commande.class.php';
require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.product.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/CommandeFournisseurIntegros.class.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'orders', 'bills', 'agenda', 'other', 'errors'));

$o = new CommandeFournisseurIntegros($db);
$salida = array('ok' => true);
$falla = function ($msg) use ($o) {
	echo json_encode(array('ok' => false, 'error' => $msg ?: ($o->error ?: implode(' ', (array) $o->errors)))), "\n";
	exit(0);
};

if ($e['op'] === 'crear') {
	$o->ref_supplier = $e['refProveedor'] ?? '';
	$o->socid = (int) $e['proveedor'];
	$o->cond_reglement_id = (int) ($e['condicionPago'] ?? 0);
	$o->mode_reglement_id = (int) ($e['modoPago'] ?? 0);
	$o->fk_account = 0;
	$o->note_private = $e['notaPrivada'] ?? '';
	$o->note_public = $e['notaPublica'] ?? '';
	$o->delivery_date = empty($e['entrega']) ? '' : dol_mktime(0, 0, 0, (int) substr($e['entrega'], 5, 2), (int) substr($e['entrega'], 8, 2), (int) substr($e['entrega'], 0, 4));
	$o->fk_incoterms = 0;
	$o->location_incoterms = '';
	$o->multicurrency_code = '';
	$o->multicurrency_tx = 0;
	$o->fk_project = 0;
	$o->array_options = array('options_fk_almacen_compra' => (string) ($e['almacen'] ?? '0'), 'options_fk_almacen_destino' => (string) ($e['almacen'] ?? '0'));
	$id = $o->create($user);
	if ($id <= 0) $falla('');
	$salida['id'] = $id;
} else {
	if ($o->fetch((int) $e['id']) <= 0) $falla('No existe');
	$o->fetch_thirdparty();
	$db->begin();
	if ($e['op'] === 'linea') {
		$qty = price2num($e['cantidad']);
		$productsupplier = new ProductFournisseur($db);
		$productsupplier->fetch((int) $e['producto']);
		$idprod = $productsupplier->id;
		$res = $productsupplier->get_buyprice(0, $qty, $idprod, 'none', $o->socid);
		if ($res > 0) {
			$productsupplier->ref_supplier = $productsupplier->ref_supplier;
		} else {
			$productsupplier->product_fourn_price_id = 0;
			$productsupplier->ref_supplier = '';
		}
		$tva_tx = isset($e['iva']) ? $e['iva'] : get_default_tva($o->thirdparty, $mysoc, $productsupplier->id, $productsupplier->product_fourn_price_id);
		$remise = isset($e['descuento']) ? $e['descuento'] : ($res > 0 ? $productsupplier->remise_percent : 0);
		if (isset($e['precio']) && empty($e['conIva'])) { $base = 'HT'; $pu_ht = price2num($e['precio'], 'MU'); $pu_ttc = 0; }
		elseif (isset($e['precio'])) { $base = 'TTC'; $pu_ht = 0; $pu_ttc = price2num($e['precio'], 'MU'); }
		else { $base = 'HT'; $pu_ht = $productsupplier->fourn_pu; $pu_ttc = 0; }
		$r = $o->addline('', $pu_ht, $qty, $tva_tx, 0, 0, $idprod, $productsupplier->product_fourn_price_id, $productsupplier->ref_supplier, $remise, $base, $pu_ttc, $productsupplier->type, 0, 0, null, null, array(), $productsupplier->fk_unit, 0, '', 0, count($o->lines) + 1);
		if ($r < 0) { $db->rollback(); $falla(''); }
		$salida['idLinea'] = $o->line->id ?? $r;
	} elseif ($e['op'] === 'editar') {
		$line = null;
		foreach ($o->lines as $l) if ((int) $l->id === (int) $e['linea']) $line = $l;
		if (!$line) $falla('No existe la línea');
		$tva = isset($e['iva']) ? $e['iva'] : $line->tva_tx;
		$remise = isset($e['descuento']) ? $e['descuento'] : $line->remise_percent;
		if (isset($e['precio']) && empty($e['conIva'])) $ht = price2num($e['precio'], '', 2);
		elseif (isset($e['precio'])) $ht = ((float) $e['precio']) / (1 + ((float) $tva / 100));
		else $ht = $line->subprice;
		$r = $o->updateline($line->id, $line->desc, $ht, price2num($e['cantidad']), $remise, $tva, 0, 0, 'HT', 0, $line->product_type, 0, 0, 0, array(), $line->fk_unit, 0, $line->ref_supplier);
		if ($r < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'quitar') {
		$r = $o->deleteLine((int) $e['linea']);
		if ($r <= 0) { $db->rollback(); $falla(''); }
		$o->line_order(true);
	} elseif ($e['op'] === 'validar') {
		$o->date_commande = dol_now();
		if ($o->valid($user) <= 0) { $db->rollback(); $falla(''); }
		$salida['ref'] = $o->ref;
	} elseif ($e['op'] === 'aprobar') {
		if ($o->approve($user, 0, 0) <= 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'rechazar') {
		$o->refuse_note = $e['motivo'] ?? '';
		$r = $o->refuse($user);
		if ($r < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'borrador') {
		if ($o->setStatus($user, 0) <= 0) { $db->rollback(); $falla(''); }
		$db->query('UPDATE '.MAIN_DB_PREFIX.'commande_fournisseur SET billed = 0 WHERE rowid = '.((int) $o->id));
		$db->query('UPDATE '.MAIN_DB_PREFIX.'commande_fournisseur SET fk_user_approve = null, fk_user_approve2 = null, date_approve = null, date_approve2 = null WHERE rowid = '.((int) $o->id));
	} elseif ($e['op'] === 'pedir') {
		$fecha = dol_mktime(0, 0, 0, (int) substr($e['fecha'], 5, 2), (int) substr($e['fecha'], 8, 2), (int) substr($e['fecha'], 0, 4));
		// La ficha lee el comentario con GETPOSTINT('comment'): un texto llega como 0.
		if ($o->commande($user, $fecha, (int) $e['metodo'], (int) ($e['comentario'] ?? 0)) <= 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'cancelar') {
		if (!empty($e['motivo'])) $o->cancel_note = $e['motivo'];
		if ($o->cancel($user) <= 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'reabrir') {
		$mapa = array(1 => 0, 2 => 0, 3 => 2, 4 => 3, 5 => 4, 6 => 2, 7 => 3, 9 => 1);
		if (!isset($mapa[(int) $o->statut])) $falla('Nada que reabrir');
		if ($o->setStatus($user, $mapa[(int) $o->statut]) <= 0) { $db->rollback(); $falla(''); }
		$db->query('UPDATE '.MAIN_DB_PREFIX.'commande_fournisseur SET billed = 0 WHERE rowid = '.((int) $o->id));
	} elseif ($e['op'] === 'recibir') {
		$comentario = $e['comentario'] ?? '';
		foreach ($e['lineas'] as $r) {
			$line = null;
			foreach ($o->lines as $l) if ((int) $l->id === (int) $r['linea']) $line = $l;
			if (!$line) { $db->rollback(); $falla('No existe la línea'); }
			$pu = $line->subprice;
			if (!empty($line->remise_percent) && !getDolGlobalString('STOCK_EXCLUDE_DISCOUNT_FOR_PMP')) {
				$pu = price2num($pu * (100 - $line->remise_percent) / 100, 'MU');
			}
			if ($o->dispatchProduct($user, (int) $line->fk_product, (float) $r['cantidad'], (int) $r['almacen'], (float) $pu, $comentario, '', '', '', (int) $line->id, 0) < 0) { $db->rollback(); $falla(''); }
		}
		if ($o->calcAndSetStatusDispatch($user, !empty($e['cerrar']) ? 1 : 0, $comentario) < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'deshacer') {
		require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.commande.dispatch.class.php';
		require_once DOL_DOCUMENT_ROOT.'/product/stock/class/mouvementstock.class.php';
		$d = new CommandeFournisseurDispatch($db);
		if ($d->fetch((int) $e['despacho']) <= 0) { $db->rollback(); $falla('No existe'); }
		$qty = $d->qty; $ent = $d->fk_entrepot; $prod = $d->fk_product; $com = $d->comment;
		if ($d->delete($user) < 0) { $db->rollback(); $falla(''); }
		if ($ent > 0 && isModEnabled('stock') && getDolGlobalString('STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER') && empty($d->fk_reception)) {
			$mouv = new MouvementStock($db);
			$mouv->origin = &$o;
			$mouv->setOrigin($o->element, $o->id);
			if ($mouv->livraison($user, $prod, $ent, $qty, 0, (string) $com, '', 0, 0, '') < 0) { $db->rollback(); $falla(''); }
		}
	} elseif ($e['op'] === 'clasificar') {
		$tipos = array('total' => 'tot', 'parcial' => 'par', 'nunca' => 'nev', 'cancelada' => 'can');
		if ($o->Livraison($user, dol_now(), $tipos[$e['tipo']], $e['comentario'] ?? '') <= 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'facturada') {
		if ($o->classifyBilled($user) <= 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'borrar') {
		if ($o->delete($user) <= 0) { $db->rollback(); $falla(''); }
	} else {
		$falla('Operación desconocida');
	}
	$db->commit();
}
echo json_encode($salida), "\n";
