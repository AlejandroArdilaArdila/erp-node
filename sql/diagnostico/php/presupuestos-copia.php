<?php
/**
 * Banco de pruebas (solo para copias): una operación de la ficha de cotizaciones de integros
 * (custom/integros/src/cotizaciones/card.php, que reemplaza a comm/propal/card.php) por proceso, con
 * las mismas llamadas a Propal que la ficha y la foto de auditoría que toma su hook (propalcard /
 * propalnote) antes de cada acción:
 *   crear      action=add                 create() con los valores del formulario + extrafields
 *   linea      action=addline             producto (precio de la ficha del producto, o el digitado HT
 *                                         o con IVA) o línea libre; precio mínimo; addline
 *   editar     action=updateline          updateline (precio HT o con IVA, como la ficha)
 *   quitar     action=confirm_deleteline  deleteLine + line_order
 *   fecha      action=setdate             set_date
 *   validez    action=setecheance         set_echeance
 *   entrega    action=setdate_livraison   setDeliveryDate
 *   refcliente action=setref_client       set_ref_client
 *   condicion  action=setconditions       setPaymentTerms
 *   modo       action=setmode             setPaymentMethods
 *   notas      notes.php                  update_note (pública y privada)
 *   validar    action=confirm_validate    valid
 *   borrador   action=modif               setDraft
 *   cerrar     action=confirm_closeas     closeProposal(2 firmado / 3 no firmado, nota privada)
 *   facturada  action=classifybilled      classifyBilled
 *   reabrir    action=confirm_reopen      reopen(1)
 *   borrar     action=confirm_delete      delete
 *
 *   COPIA=mercaboy_prueba_presup_php DOCUMENTOS=/tmp/.../documentos-prueba-presup \
 *     ENTRADA='{"op":"crear","usuario":1,"cliente":137,...}' php83 presupuestos-copia.php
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
// Sin PDF: erp-node todavía no lo genera y el banco compara la base.
$conf->global->MAIN_DISABLE_PDF_AUTOUPDATE = 1;

require_once DOL_DOCUMENT_ROOT.'/comm/propal/class/propal.class.php';
require_once DOL_DOCUMENT_ROOT.'/product/class/product.class.php';
require_once DOL_DOCUMENT_ROOT.'/core/class/extrafields.class.php';
require_once DOL_DOCUMENT_ROOT.'/core/lib/price.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/productos.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/ventas_tabs_cambios.lib.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'propal', 'bills', 'agenda', 'other', 'errors', 'products'));
$extrafields = new ExtraFields($db);

$o = new Propal($db);
$salida = array('ok' => true);
$falla = function ($msg) use ($o) {
	echo json_encode(array('ok' => false, 'error' => $msg ?: ($o->error ?: implode(' ', (array) $o->errors)))), "\n";
	exit(0);
};
/** Fecha AAAA-MM-DD a las 12:00, como dol_mktime(12, 0, 0, …) de la ficha. */
$fecha = function ($t) {
	return empty($t) ? '' : dol_mktime(12, 0, 0, (int) substr($t, 5, 2), (int) substr($t, 8, 2), (int) substr($t, 0, 4));
};
$usermustrespectpricemin = ((getDolGlobalString('MAIN_USE_ADVANCED_PERMS') && !$user->hasRight('produit', 'ignore_price_min_advance')) || !getDolGlobalString('MAIN_USE_ADVANCED_PERMS'));

if ($e['op'] === 'crear') {
	$o->socid = (int) $e['cliente'];
	$o->fetch_thirdparty();
	$datep = $fecha($e['fecha']);
	$o->ref = '';
	$o->ref_customer = $e['refCliente'] ?? '';
	$o->ref_client = $o->ref_customer;
	$o->datep = $datep;
	$o->date = $datep;
	$o->delivery_date = $fecha($e['entrega'] ?? '');
	$o->availability_id = 0;
	$o->demand_reason_id = 0;
	$o->fk_delivery_address = 0;
	$o->shipping_method_id = 0;
	$o->warehouse_id = 0;
	$o->duree_validite = price2num((string) $e['validez']);
	$o->cond_reglement_id = (int) ($e['condicionPago'] ?? 0);
	$o->deposit_percent = 0;
	$o->mode_reglement_id = (int) ($e['modoPago'] ?? 0);
	$o->fk_account = 0;
	$o->contact_id = 0;
	$o->fk_project = 0;
	$o->model_pdf = getDolGlobalString('PROPALE_ADDON_PDF');
	$o->author = $user;
	$o->user_author_id = $user->id;
	$o->note_private = $e['notaPrivada'] ?? '';
	$o->note_public = $e['notaPublica'] ?? '';
	$o->fk_incoterms = 0;
	$o->location_incoterms = '';
	$o->origin = '';
	$o->origin_id = 0;
	$extrafields->fetch_name_optionals_label($o->table_element);
	if ($extrafields->setOptionalsFromPost(null, $o) < 0) $falla('extrafields');
	$db->begin();
	$id = $o->create($user);
	if ($id <= 0) { $db->rollback(); $falla(''); }
	$db->commit();
	$salida['id'] = $id;
} else {
	if ($o->fetch((int) $e['id']) <= 0) $falla('No existe');
	$o->fetch_thirdparty();
	// Hook de la ficha (plugin auditoria_modulos/ventas.php): foto de antes de la pestaña
	integrosVentasTabsAuditoria('cotizacion', $o->id, '', $e['op'] === 'notas' ? 'notas' : 'ficha', false, true);
	/** prepararDescuento(): descuento por monto (sin IVA) sobre el total de la línea → %. */
	$descuento = function ($precioHt, $cantidad) use ($e) {
		if (isset($e['descuentoMonto'])) {
			$monto = price2num($e['descuentoMonto']);
			$pu = price2num($precioHt);
			$q = price2num($cantidad ?? 1);
			if ((float) $q <= 0) $q = 1;
			return $pu > 0 ? ($monto / ((float) $pu * (float) $q)) * 100 : null;
		}
		return $e['descuento'] ?? null;
	};
	$db->begin();
		if ($e['op'] === 'linea') {
			// action=addline de la ficha de integros (sin precios por almacén ni margen de redondeo TTC:
			// mercaboy no los tiene; las reglas de redondeo están apagadas)
			$d = $descuento((isset($e['precio']) && empty($e['conIva'])) ? $e['precio'] : '', $e['cantidad']);
			$qty = price2num($e['cantidad'], 'MS', 2);
			$remise_percent = $d !== null ? price2num($d, '', 2) : 0;
			if (empty($remise_percent)) $remise_percent = 0;
			$price_ht = (isset($e['precio']) && empty($e['conIva'])) ? price2num($e['precio'], 'MU', 2) : '';
			$price_ttc = (isset($e['precio']) && !empty($e['conIva'])) ? price2num($e['precio'], 'MU', 2) : '';
			if (empty($e['producto']) && getDolGlobalString('MAIN_DISABLE_FREE_LINES')) { $db->rollback(); $falla($langs->trans("ErrorFieldRequired", $langs->transnoentitiesnoconv("ProductOrService"))); }
			if (!($qty >= 0)) { $db->rollback(); $falla('Cantidad negativa'); }
			$price_min = $price_min_ttc = 0;
			$tva_tx = (string) ($e['iva'] ?? '0');
			$price_base_type = 'HT';
			if (!empty($e['producto'])) {
				$idprod = (int) $e['producto'];
				$prod = new Product($db);
				$prod->fetch($idprod);
				$label = '';
				$dp = $prod->getSellPrice($mysoc, $o->thirdparty, 0);
				$pu_ht = $dp['pu_ht'];
				$pu_ttc = $dp['pu_ttc'];
				$price_min = $dp['price_min'];
				$price_min_ttc = isset($dp['price_min_ttc']) ? $dp['price_min_ttc'] : null;
				$price_base_type = empty($dp['price_base_type']) ? 'HT' : $dp['price_base_type'];
				$tmpvat = price2num(preg_replace('/\s*\(.*\)/', '', $tva_tx));
				$tmpprodvat = price2num(preg_replace('/\s*\(.*\)/', '', (string) $prod->tva_tx));
				if (!empty($price_ht) || (string) $price_ht === '0') {
					if (round((float) price2num($price_ht), 2) != round((float) $pu_ht, 2)) {
						$pu_ht = price2num($price_ht, 'MU');
						$pu_ttc = price2num((float) $pu_ht * (1 + ((float) $tmpvat / 100)), 'MU');
					}
				} elseif (!empty($price_ttc) || (string) $price_ttc === '0') {
					$pu_ttc = price2num($price_ttc, 'MU');
					$pu_ht = price2num((float) $pu_ttc / (1 + ((float) $tmpvat / 100)));
				} elseif ($tmpvat != $tmpprodvat) {
					if ($price_base_type != 'HT') $pu_ht = price2num((float) $pu_ttc / (1 + ($tmpvat / 100)), 'MU');
					else $pu_ttc = price2num((float) $pu_ht * (1 + ($tmpvat / 100)), 'MU');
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
			} else {
				$idprod = 0;
				$pu_ht = price2num($price_ht, 'MU');
				$pu_ttc = price2num($price_ttc, 'MU');
				$tva_npr = 0;
				$label = '';
				$desc = $e['descripcion'] ?? '';
				if ($desc === '') { $db->rollback(); $falla('Descripción requerida'); }
				$type = (int) ($e['tipo'] ?? 0);
				$fk_unit = '';
				if ($pu_ttc && !$pu_ht) $price_base_type = 'TTC';
			}
			$info_bits = $tva_npr ? 1 : 0;
			$localtax1_tx = get_localtax($tva_tx, 1, $o->thirdparty, $tva_npr);
			$localtax2_tx = get_localtax($tva_tx, 2, $o->thirdparty, $tva_npr);
			if ($usermustrespectpricemin) {
				if ($pu_ht && $price_min && (((float) price2num($pu_ht) * (1 - $remise_percent / 100)) < price2num($price_min, 'MU')) && $price_base_type == 'HT') {
					$db->rollback();
					$falla($langs->trans("CantBeLessThanMinPrice", price(price2num($price_min, 'MU'), 0, $langs, 0, 0, -1, $conf->currency)));
				} elseif ($pu_ttc && $price_min_ttc && (((float) price2num($pu_ttc) * (1 - $remise_percent / 100)) < price2num($price_min_ttc, 'MU')) && $price_base_type == 'TTC') {
					$db->rollback();
					$falla($langs->trans("CantBeLessThanMinPriceInclTax", price(price2num($price_min_ttc, 'MU'), 0, $langs, 0, 0, -1, $conf->currency)));
				}
			}
			$rank = -1;
			$r = $o->addline($desc, $pu_ht, $qty, $tva_tx, $localtax1_tx, $localtax2_tx, $idprod, $remise_percent, $price_base_type, $pu_ttc, $info_bits, $type, min($rank, count($o->lines) + 1), 0, 0, 0, '', $label, '', '', array(), $fk_unit, '', 0, 0);
			if ($r > 0 && $price_base_type == 'HT' && $pu_ht !== '') integrosPropalLineaPrecisionCompleta($db, $r, $pu_ht, $remise_percent);
			if ($r <= 0) { $db->rollback(); $falla(''); }
			$salida['idLinea'] = $r;
		} elseif ($e['op'] === 'editar') {
			// action=updateline de la ficha de integros: el formulario manda todos los campos de la línea.
			// Sin revisión de precio mínimo: integros la hace antes de definir $price_base_type y nunca aplica.
			$line = null;
			foreach ($o->lines as $l) if ((int) $l->id === (int) $e['linea']) $line = $l;
			if (!$line) { $db->rollback(); $falla('No existe la línea'); }
			$vat_rate = (string) ($e['iva'] ?? $line->tva_tx);
			if (isset($e['precio']) && !empty($e['conIva'])) { $pu_ht = ''; $pu_ttc = price2num($e['precio'], '', 2); }
			else { $pu_ht = price2num($e['precio'] ?? $line->subprice, '', 2); $pu_ttc = ''; }
			$qtyEnt = $e['cantidad'] ?? $line->qty;
			$d = $descuento($pu_ht, $qtyEnt);
			$remise_percent = $d !== null ? price2num($d, '', 2) : price2num($line->remise_percent, '', 2);
			if (empty($remise_percent)) $remise_percent = 0;
			$special_code = $qtyEnt ? 0 : 3;
			$description = array_key_exists('descripcion', $e) ? dol_htmlcleanlastbr((string) $e['descripcion']) : $line->desc;
			$qty = price2num($qtyEnt, 'MS');
			$pu = $pu_ht;
			$price_base_type = 'HT';
			if (empty($pu) && !empty($pu_ttc)) { $pu = $pu_ttc; $price_base_type = 'TTC'; }
			$r = $o->updateline($line->id, $pu, $qty, $remise_percent, $vat_rate, 0, 0, $description, $price_base_type, 0, $special_code, 0, 0, $line->fk_fournprice, $line->pa_ht, '', $line->product_type, '', '', array(), $line->fk_unit, '');
			if ($r > 0 && $price_base_type == 'HT') integrosPropalLineaPrecisionCompleta($db, $line->id, $pu, $remise_percent);
			if ($r < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'quitar') {
		$r = $o->deleteLine((int) $e['linea']);
		if ($r <= 0) { $db->rollback(); $falla(''); }
		$o->line_order(true);
	} elseif ($e['op'] === 'fecha') {
			$datep = $fecha($e['fecha']);
			$r = $o->set_date($user, $datep);
			// La ficha de integros corre el vencimiento con la fecha (sin trigger)
			if ($r > 0 && !empty($o->duree_validite) && !empty($o->fin_validite)) $r = $o->set_echeance($user, $datep + ($o->duree_validite * 24 * 3600), 1);
			if ($r < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'validez') {
		if ($o->set_echeance($user, $fecha($e['validez'])) < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'entrega') {
		if ($o->setDeliveryDate($user, $fecha($e['entrega'] ?? '')) < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'refcliente') {
		if ($o->set_ref_client($user, $e['refCliente'] ?? '') < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'condicion') {
		if ($o->setPaymentTerms((int) $e['condicionPago']) < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'modo') {
		if ($o->setPaymentMethods((int) $e['modoPago']) < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'notas') {
		if (array_key_exists('notaPublica', $e) && $o->update_note($e['notaPublica'] ?? '', '_public') < 0) { $db->rollback(); $falla(''); }
		if (array_key_exists('notaPrivada', $e) && $o->update_note($e['notaPrivada'] ?? '', '_private') < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'validar') {
		$r = $o->valid($user);
		if ($r < 0) { $db->rollback(); $falla(''); }
		if ($r === 0) { $db->rollback(); $falla('Ya validado'); }
		$salida['ref'] = $o->ref;
	} elseif ($e['op'] === 'borrador') {
		if ($o->setDraft($user) <= 0) { $db->rollback(); $falla('No se pudo volver a borrador'); }
	} elseif ($e['op'] === 'cerrar') {
		if ((int) $o->status !== Propal::STATUS_VALIDATED) { $db->rollback(); $falla('Solo se cierra un presupuesto validado'); }
		if ($o->closeProposal($user, (int) $e['estado'], $e['nota'] ?? '') < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'facturada') {
		if ($o->classifyBilled($user, 0, '') < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'reabrir') {
		if (!in_array((int) $o->status, array(2, 3, 4, -1), true)) { $db->rollback(); $falla('Nada que reabrir'); }
		if ($o->reopen($user, Propal::STATUS_VALIDATED) < 0) { $db->rollback(); $falla(''); }
	} elseif ($e['op'] === 'borrar') {
		$db->commit();
		if ($o->delete($user) <= 0) $falla('');
		echo json_encode($salida), "\n";
		exit(0);
	} else {
		$db->rollback();
		$falla('Operación desconocida');
	}
	$db->commit();
}
echo json_encode($salida), "\n";
