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
 *   linea          action=addline            producto (precio de la ficha o el digitado sin IVA o con
 *                                            IVA), descuento en % o en pesos (remise/remise_type, como
 *                                            formCommande.js), precio mínimo, stock y Commande::addline
 *   editarlinea    action=updateline         Commande::updateline (el formulario manda todos los campos)
 *   quitarlinea    action=confirm_deleteline Commande::deleteLine + line_order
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
require_once DOL_DOCUMENT_ROOT.'/product/class/product.class.php';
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
	} elseif (in_array($op, array('linea', 'editarlinea', 'quitarlinea'), true)) {
		// Bloqueo de integros: pedido con facturas vinculadas
		$o->fetchObjectLinked();
		if (!empty($o->linkedObjectsIds['facture'])) $falla($langs->trans('ErrorCannotModifyOrderWithInvoices'));
		$usermustrespectpricemin = ((getDolGlobalString('MAIN_USE_ADVANCED_PERMS') && !$user->hasRight('produit', 'ignore_price_min_advance')) || !getDolGlobalString('MAIN_USE_ADVANCED_PERMS'));
		// remise/remise_type del formulario: % (0) o pesos sin IVA (1)
		$remise_type = isset($e['descuentoMonto']) ? 1 : 0;
		$remise = price2num($remise_type ? $e['descuentoMonto'] : ($e['descuento'] ?? 0), '', 2);
		if (empty($remise)) $remise = 0;
		$db->begin();
		if ($op === 'linea') {
			$qty = price2num($e['cantidad'], 'MS', 2);
			$remise_percent = 0; // el formulario no manda remise_percent: la revisión del mínimo lo usa así
			$price_ht = (isset($e['precio']) && empty($e['conIva'])) ? price2num($e['precio'], 'MU', 2) : '';
			$price_ttc = (isset($e['precio']) && !empty($e['conIva'])) ? price2num($e['precio'], 'MU', 2) : '';
			if (empty($e['producto'])) { $db->rollback(); $falla('Producto obligatorio'); }
			if ($qty == '') { $db->rollback(); $falla('Cantidad obligatoria'); }
			if ($qty < 0) { $db->rollback(); $falla('Cantidad negativa'); }
			$tva_tx = (string) ($e['iva'] ?? '');
			$price_base_type = 'HT';
			$idprod = (int) $e['producto'];
			$prod = new Product($db);
			$prod->fetch($idprod);
			$label = '';
			$dp = $prod->getSellPrice($mysoc, $o->thirdparty, 0);
			if (empty($tva_tx)) $tva_tx = get_default_tva($mysoc, $o->thirdparty, $prod->id);
			$pu_ht = $dp['pu_ht'];
			$pu_ttc = $dp['pu_ttc'];
			$price_min = $dp['price_min'];
			$price_min_ttc = isset($dp['price_min_ttc']) ? $dp['price_min_ttc'] : null;
			$price_base_type = empty($dp['price_base_type']) ? 'HT' : $dp['price_base_type'];
			$tmpvat = (float) price2num(preg_replace('/\s*\(.*\)/', '', $tva_tx));
			$tmpprodvat = (float) price2num(preg_replace('/\s*\(.*\)/', '', (string) $prod->tva_tx));
			if (!empty($price_ht) || $price_ht === '0') {
				if (round((float) $price_ht, 2) != round((float) $pu_ht, 2)) {
					$pu_ht = (float) price2num($price_ht, 'MU');
					$pu_ttc = (float) price2num((float) $pu_ht * (1 + ($tmpvat / 100)), 'MU');
				}
			} elseif (!empty($price_ttc) || $price_ttc === '0') {
				$pu_ttc = (float) price2num($price_ttc, 'MU');
				$pu_ht = (float) price2num((float) $pu_ttc / (1 + ($tmpvat / 100)));
			} elseif ($tmpvat != $tmpprodvat) {
				if ($price_base_type != 'HT') $pu_ht = (float) price2num($pu_ttc / (1 + ($tmpvat / 100)), 'MU');
				else $pu_ttc = (float) price2num($pu_ht * (1 + ($tmpvat / 100)), 'MU');
			}
			$product_desc = $e['descripcion'] ?? '';
			$desc = $prod->description;
			if ($product_desc == $desc && getDolGlobalString('PRODUIT_AUTOFILL_DESC')) $product_desc = '';
			if (!empty($product_desc) && getDolGlobalString('MAIN_NO_CONCAT_DESCRIPTION')) $desc = $product_desc;
			else $desc = dol_concatdesc($desc, $product_desc, '', getDolGlobalString('MAIN_CHANGE_ORDER_CONCAT_DESCRIPTION'));
			if (!getDolGlobalString('MAIN_PRODUCT_DISABLE_CUSTOMCOUNTRYCODE') && (!empty($prod->customcode) || !empty($prod->country_code))) {
				$tmptxt = '(';
				if (!empty($prod->customcode)) $tmptxt .= $langs->transnoentitiesnoconv("CustomCode").': '.$prod->customcode;
				if (!empty($prod->customcode) && !empty($prod->country_code)) $tmptxt .= ' - ';
				if (!empty($prod->country_code)) $tmptxt .= $langs->transnoentitiesnoconv("CountryOrigin").': '.getCountry($prod->country_code, 0, $db, $langs, 0);
				$tmptxt .= ')';
				$desc = dol_concatdesc($desc, $tmptxt);
			}
			$type = $prod->type;
			$fk_unit = $prod->fk_unit;
			$tva_npr = 0;
			$info_bits = 0;
			$localtax1_tx = get_localtax($tva_tx, 1, $o->thirdparty);
			$localtax2_tx = get_localtax($tva_tx, 2, $o->thirdparty);
			$desc = dol_htmlcleanlastbr($desc);
			if ($usermustrespectpricemin) {
				if ($pu_ht && $price_min && (((float) price2num($pu_ht, 'MU') * (1 - $remise_percent / 100)) < (float) price2num($price_min, 'MU')) && $price_base_type == 'HT') {
					$db->rollback(); $falla($langs->trans("CantBeLessThanMinPrice", price(price2num($price_min, 'MU'), 0, $langs, 0, 0, -1, $conf->currency)));
				} elseif ($pu_ttc && $price_min_ttc && (((float) price2num($pu_ttc, 'MU') * (1 - $remise_percent / 100)) < (float) price2num($price_min_ttc, 'MU')) && $price_base_type == 'TTC') {
					$db->rollback(); $falla($langs->trans("CantBeLessThanMinPriceInclTax", price(price2num($price_min_ttc, 'MU'), 0, $langs, 0, 0, -1, $conf->currency)));
				}
			}
			if (isModEnabled('stock') && $idprod > 0 && $type == 0 && (!getDolGlobalInt('STOCK_ALLOW_NEGATIVE_TRANSFER') || getDolGlobalInt('STOCK_MUST_BE_ENOUGH_FOR_ORDER'))) {
				$tmpProduct = new Product($db);
				if ($tmpProduct->fetch($idprod) > 0 && $tmpProduct->stock_reel < $qty) {
					$langs->load('products');
					$db->rollback();
					$falla('El stock no es suficiente para el producto '.$tmpProduct->ref.'. ('.$langs->trans('Available').': '.price2num($tmpProduct->stock_reel, 'MS').', '.$langs->trans('QtyOrdered').': '.price2num($qty, 'MS').')');
				}
			}
			if ($remise_type == 0) {
				$remise_percent = $remise;
			} else {
				$tot = (float) $pu_ht * (float) $qty;
				if ($tot > 0) $remise_percent = ($remise / $tot) * 100;
			}
			$array_options = array('options_tipo_descuento' => $remise_type, 'options_monto_descuento' => $remise_type == 1 ? $remise : 0);
			if (isModEnabled('precios') && is_readable(DOL_DOCUMENT_ROOT.'/custom/precios/lib/redondeo.lib.php')) {
				require_once DOL_DOCUMENT_ROOT.'/custom/precios/lib/redondeo.lib.php';
				$remise_percent = preciosRedondeoAjustarDescuentoLinea('pedido', (float) $pu_ht, (float) $pu_ttc, (float) $qty, 0, (float) $remise_percent, (float) $tva_tx, (string) $price_base_type);
			}
			$rank = -1;
			$r = $o->addline($desc, $pu_ht, $qty, $tva_tx, $localtax1_tx, $localtax2_tx, $idprod, $remise_percent, $info_bits, 0, $price_base_type, $pu_ttc, '', '', $type, min($rank, count($o->lines) + 1), 0, 0, '', '', $label, $array_options, $fk_unit, '', 0, 0);
			if ($r <= 0) { $db->rollback(); $falla($error($o)); }
			if ((string) price2num($pu_ht) !== (string) price2num($pu_ht, 'MU')) {
				$db->query("UPDATE ".MAIN_DB_PREFIX."commandedet SET subprice = ".price2num($pu_ht)." WHERE rowid = ".intval($r));
				$o->update_price(1, 'auto', 0, $mysoc);
			}
			$salida['idLinea'] = $r;
		} elseif ($op === 'editarlinea') {
			$line = null;
			foreach ($o->lines as $l) if ((int) $l->id === (int) $e['linea']) $line = $l;
			if (!$line) { $db->rollback(); $falla('No existe la línea'); }
			$description = array_key_exists('descripcion', $e) ? dol_htmlcleanlastbr((string) $e['descripcion']) : $line->desc;
			$vat_rate = (string) ($e['iva'] ?? $line->tva_tx);
			if (isset($e['precio']) && !empty($e['conIva'])) { $pu_ht = ''; $pu_ttc = price2num($e['precio'], '', 2); }
			else { $pu_ht = price2num($e['precio'] ?? $line->subprice, '', 2); $pu_ttc = ''; }
			$qty = price2num($e['cantidad'] ?? $line->qty, 'MS', 2);
			if (!isset($e['descuento']) && !isset($e['descuentoMonto'])) {
				// el formulario trae el descuento de la línea
				$remise_type = (int) ($line->array_options['options_tipo_descuento'] ?? 0);
				$remise = $remise_type == 1 ? price2num($line->array_options['options_monto_descuento'] ?? 0) : price2num($line->remise_percent);
			}
			$pu_equivalent = $pu_ht;
			$remise_percent = 0;
			if ($remise_type == 0) $remise_percent = $remise;
			else { $t = (float) $pu_equivalent * (float) $qty; if ($t > 0) $remise_percent = ($remise / $t) * 100; }
			$array_options = array('options_tipo_descuento' => $remise_type, 'options_monto_descuento' => $remise_type == 1 ? $remise : 0);
			$special_code = $qty ? 0 : 3;
			if ($line->fk_product) {
				$product = new Product($db);
				$product->fetch($line->fk_product);
				$price_min = $product->price_min;
				$price_min_ttc = $product->price_min_ttc;
				$pu_equivalent_ttc = $pu_ttc;
				$pbt = ($pu_ht === '' || $pu_ht === null) && $pu_ttc ? 'TTC' : 'HT';
				if ($usermustrespectpricemin) {
					if ($pu_equivalent && $price_min && (((float) price2num($pu_equivalent) * (1 - $remise_percent / 100)) < (float) price2num($price_min, 'MU')) && $pbt == 'HT') {
						$db->rollback(); $falla($langs->trans("CantBeLessThanMinPrice", price(price2num($price_min, 'MU'), 0, $langs, 0, 0, -1, $conf->currency)));
					} elseif ($pu_equivalent_ttc && $price_min_ttc && (((float) price2num($pu_equivalent_ttc) * (1 - $remise_percent / 100)) < (float) price2num($price_min_ttc, 'MU')) && $pbt == 'TTC') {
						$db->rollback(); $falla($langs->trans("CantBeLessThanMinPriceInclTax", price(price2num($price_min_ttc, 'MU'), 0, $langs, 0, 0, -1, $conf->currency)));
					}
				}
			}
			if ($qty < 0) { $db->rollback(); $falla('Cantidad negativa'); }
			$rq = $db->query("SELECT SUM(qty_realizada) AS qty_max FROM ".MAIN_DB_PREFIX."integros_precommande_venta_link WHERE fk_commandedet = ".((int) $line->id));
			if ($rq && ($oq = $db->fetch_object($rq)) && $oq->qty_max !== null && $qty > (float) $oq->qty_max + 0.0001) {
				$db->rollback(); $falla("No se puede modificar la cantidad porque esta línea proviene de pre-orden(es): la cantidad máxima permitida es ".(float) $oq->qty_max.".");
			}
			$price_base_type = 'HT';
			$pu = $pu_ht;
			if (empty($pu) && !empty($pu_ttc)) { $pu = $pu_ttc; $price_base_type = 'TTC'; }
			if (isModEnabled('precios') && is_readable(DOL_DOCUMENT_ROOT.'/custom/precios/lib/redondeo.lib.php')) {
				require_once DOL_DOCUMENT_ROOT.'/custom/precios/lib/redondeo.lib.php';
				$tv = (float) price2num(preg_replace('/\s*\(.*\)/', '', $vat_rate));
				$remise_percent = preciosRedondeoAjustarDescuentoLinea('pedido', $price_base_type == 'TTC' ? (float) $pu / (1 + $tv / 100) : (float) $pu, $price_base_type == 'TTC' ? (float) $pu : (float) $pu * (1 + $tv / 100), (float) $qty, 0, (float) $remise_percent, $tv, (string) $price_base_type);
			}
			$r = $o->updateline($line->id, $description, $pu, $qty, $remise_percent, $vat_rate, get_localtax($vat_rate, 1, $o->thirdparty, $mysoc), get_localtax($vat_rate, 2, $o->thirdparty, $mysoc), $price_base_type, 0, '', '', $line->product_type, 0, 0, $line->fk_fournprice, $line->pa_ht, '', $special_code, $array_options, $line->fk_unit, 0);
			if ($r < 0) { $db->rollback(); $falla($error($o)); }
		} else {
			$r = $o->deleteLine($user, (int) $e['linea']);
			if ($r <= 0) { $db->rollback(); $falla($error($o) ?: 'No se pudo eliminar'); }
			$o->line_order(true);
		}
		$db->commit();
		$r = 1;
	} else {
		$falla('Operación desconocida');
	}
	if ($r < 0) $falla($error($o));
	if ($r === 0) $salida['sinCambio'] = true;
}
echo json_encode($salida), "\n";
