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
 *   pdf        builddoc (cotizacion_simple) contenido del PDF antes de dibujarlo (no escribe)
 *   facturar   facture/card.php action=add origin=propal: factura estándar en borrador con las líneas
 *              elegidas (Facture::create + addline + update_price, campos de integros) y su auditoría
 *   enviar     action=presend + send      asunto y mensaje de la plantilla (presend) y lo que
 *                                         actions_sendmails.inc.php hace tras enviar: el trigger
 *                                         PROPAL_SENTBYMAIL (el correo no sale)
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

if ($e['op'] === 'pdf') {
	require_once DOL_DOCUMENT_ROOT.'/core/modules/propale/doc/pdf_cotizacion_simple.modules.php';
	/** Expone lo que el formato calcula antes de dibujar. */
	class ContenidoCotizacionSimple extends pdf_cotizacion_simple
	{
		public static function parrafos($html)
		{
			$t = preg_replace('/<br\s*\/?>/i', "\n", (string) $html);
			$t = preg_replace('/<\/(p|li|div|tr|h[1-6])>/i', "\n\n", $t);
			$t = html_entity_decode(strip_tags($t), ENT_QUOTES | ENT_HTML5, 'UTF-8');
			$salida = array();
			foreach (preg_split('/\n\s*\n/', $t) as $p) {
				$p = trim(implode("\n", array_map('trim', explode("\n", $p))));
				if ($p !== '') $salida[] = $p;
			}
			return $salida;
		}
		public function contenido($object, $outputlangs)
		{
			$object->fetch_thirdparty();
			$this->usaMultimoneda = false;
			$em = $this->emetteur;
			$empresa = array($em->name);
			if ($em->idprof1) $empresa[] = 'NIT '.$em->idprof1;
			if ($em->address) $empresa[] = str_replace(array("\r\n", "\n"), ' ', $em->address);
			if ($em->phone) $empresa[] = 'Tel: '.$em->phone;
			$ciudad = trim($em->town.($em->country ? ' - '.$em->country : ''), ' -');
			if ($ciudad) $empresa[] = $ciudad;
			$tp = $object->thirdparty;
			$caja = array(
				array('Para :', (string) $tp->name),
				array('Nit :', (string) $tp->idprof1),
				array('Fecha :', dol_print_date($object->date, '%Y-%m-%d', false, $outputlangs, true)),
			);
			if (!empty($object->fin_validite)) $caja[] = array('Válida hasta :', dol_print_date($object->fin_validite, '%Y-%m-%d', false, $outputlangs, true));
			$filas = array();
			$item = 0;
			foreach ($object->lines as $line) {
				if ((int) $line->special_code === 104777) continue;
				$filas[] = array_map('strval', $this->buildLineRow($line, ++$item));
			}
			$totales = array();
			foreach ($this->calcularTotales($object) as $t) $totales[] = array($t[0], $this->fmt($t[1]));
			$cierreCrudo = getDolGlobalString('INTEGROS_FMT_COTIZACION_CIERRE');
			$cond = $this->condicionesHtml($object, $outputlangs, (string) $object->note_public.$cierreCrudo);
			$nota = trim((string) $object->note_public) !== '' ? integros_pdf_sustituir((string) $object->note_public, $object, $outputlangs) : '';
			if (trim(dol_string_nohtmltag($nota)) !== '') {
				$cond .= '<p>'.(dol_textishtml($nota) ? $nota : dol_nl2br(dol_escape_htmltag($nota, 0, 1))).'</p>';
			}
			$cierre = integros_pdf_getTextoFormato('cotizacion', 'cierre', $object, $outputlangs);
			if ($cierre !== '') $cond .= $cierre;
			$intro = integros_pdf_getTextoFormato('cotizacion', 'intro', $object, $outputlangs);
			$firma = $this->firmaComercial($object);
			return array(
				'empresa' => $empresa,
				'caja' => $caja,
				'moneda' => $this->textoMoneda($object),
				'intro' => implode("\n\n", self::parrafos($intro)),
				'filas' => $filas,
				'totales' => $totales,
				'condiciones' => self::parrafos($cond),
				'firma' => $firma === '' ? array() : array_values(array_filter(array_map('trim', explode("\n", html_entity_decode(strip_tags(preg_replace('/<br\s*\/?>/i', "\n", $firma)), ENT_QUOTES | ENT_HTML5, 'UTF-8'))), 'strlen')),
			);
		}
	}
	if ($o->fetch((int) $e['id']) <= 0) $falla('No existe');
	$modelo = new ContenidoCotizacionSimple($db);
	echo json_encode(array('ok' => true, 'contenido' => $modelo->contenido($o, $langs)), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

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
} elseif ($e['op'] === 'facturar') {
	// Ficha de facturas de integros (custom/integros/facture/card.php) action=add con origin=propal:
	// factura estándar al 100 %, con las líneas elegidas de la cotización (toselect)
	require_once DOL_DOCUMENT_ROOT.'/compta/facture/class/facture.class.php';
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/integros.lib.php';
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/facturas.lib.php';
	require_once DOL_DOCUMENT_ROOT.'/core/lib/date.lib.php';
	if ($o->fetch((int) $e['id']) <= 0) $falla('No existe');
	$o->fetch_thirdparty();
	if ((int) $o->status !== Propal::STATUS_SIGNED || getDolGlobalString('PROPOSAL_ARE_NOT_BILLABLE')) $falla('Solo se factura un presupuesto firmado.');
	$f = new Facture($db);
	$extrafields->fetch_name_optionals_label($f->table_element);
	// Formulario de creación: los campos adicionales con lo que trae la cotización ($object->array_options =
	// $objectsrc->array_options) y el tipo de factura filtrado; lo que el usuario cambie llega por POST
	$o->fetch_optionals();
	$_POST = array();
	foreach ($o->array_options as $k => $v) $_POST[$k] = $v;
	$_POST['options_tipo_fac'] = $e['tipoFac'] ?? integrosFiltrarOpcionesTipoFac($extrafields, $f->table_element);
	if (array_key_exists('almacen', $e)) $_POST['options_fk_almacen_venta'] = $e['almacen'];
	if ($extrafields->setOptionalsFromPost(null, $f) < 0) $falla('extrafields');
	$f->array_options['options_ciiu_aplicado'] = resolverCiiuAplicadoEmpresa('', $e['ciiu'] ?? '');
	$cuenta = (int) ($e['cuenta'] ?? 0);
	$f->array_options['options_metodoPago'] = json_encode(array());
	if (!empty($cuenta)) $f->array_options['options_metodoPago'] = json_encode(array(array('idMetodo' => $cuenta, 'valor' => 0)));
	if (!empty($e['contacto'])) $f->array_options['options_contacto'] = (string) $e['contacto'];
	$dateinvoice = dol_mktime(0, 0, 0, (int) substr($e['fecha'], 5, 2), (int) substr($e['fecha'], 8, 2), (int) substr($e['fecha'], 0, 4), 'tzserver');
	if ($dateinvoice > (dol_get_last_hour(dol_now('tzuserrel')) + getDolGlobalInt('INVOICE_MAX_FUTURE_DELAY'))) $falla($langs->trans('ErrorDateIsInFuture'));
	$db->begin();
	$f->socid = $o->socid;
	$f->type = Facture::TYPE_STANDARD;
	$f->subtype = '';
	$f->ref = '';
	$f->date = $dateinvoice;
	$f->date_pointoftax = '';
	$f->note_public = trim((string) ($e['notaPublica'] ?? ''));
	$f->note_private = trim((string) ($e['notaPrivada'] ?? ''));
	$f->ref_client = $o->ref_client;
	$f->ref_customer = $o->ref_client;
	$f->model_pdf = getDolGlobalString('FACTURE_ADDON_PDF');
	$f->fk_project = $o->fk_project;
	$f->cond_reglement_id = (int) $e['condicionPago'];
	$f->mode_reglement_id = getDolGlobalInt('PREDEFINED_PAYMENT_MODE');
	$f->fk_account = $cuenta;
	$f->amount = price2num('');
	$f->fk_incoterms = '';
	$f->location_incoterms = '';
	$f->multicurrency_code = '';
	$f->multicurrency_tx = 0;
	$f->retained_warranty = 0;
	$f->retained_warranty_fk_cond_reglement = 0;
	$f->retained_warranty_date_limit = $f->calculate_date_lim_reglement($f->retained_warranty_fk_cond_reglement);
	$f->fetch_thirdparty();
	$f->origin = 'propal';
	$f->origin_id = $o->id;
	$f->linked_objects[$f->origin] = $f->origin_id;
	$idFactura = $f->create($user);
	if ($idFactura <= 0) { $db->rollback(); $falla($f->error ?: implode(' ', (array) $f->errors)); }
	$o->fetch_lines();
	$elegidas = $e['lineas'] ?? array_map(function ($l) { return $l->id; }, $o->lines);
	$fk_parent_line = 0;
	foreach ($o->lines as $l) {
		if (!in_array($l->id, $elegidas)) continue;
		if ($l->subprice < 0) { $db->rollback(); $falla('Línea negativa: el banco no la cubre'); }
		$product_type = $l->product_type ?? ($l->type ?? Product::TYPE_PRODUCT);
		$date_start = $l->date_start ?: false;
		$date_end = $l->date_end ?: false;
		if (($l->product_type != 9 && empty($l->fk_parent_line)) || $l->product_type == 9) $fk_parent_line = 0;
		$l->fetch_optionals();
		$tva_tx = $l->tva_tx;
		if (!empty($l->vat_src_code) && !preg_match('/\(/', $tva_tx)) $tva_tx .= ' ('.$l->vat_src_code.')';
		$r = $f->addline($l->desc ?: '', $l->subprice, $l->qty, $tva_tx, get_localtax($tva_tx, 1, $f->thirdparty), get_localtax($tva_tx, 2, $f->thirdparty), $l->fk_product, $l->remise_percent, $date_start, $date_end, 0, $l->info_bits, $l->fk_remise_except, 'HT', 0, $product_type, $l->rang, $l->special_code, $f->origin, $l->rowid, $fk_parent_line, $l->fk_fournprice, $l->pa_ht, $l->label ?: '', $l->array_options, $l->situation_percent ?? 100, $l->fk_prev_id ?? 0, $l->fk_unit, 0, '', 1);
		if ($r <= 0) { $db->rollback(); $falla($f->error ?: implode(' ', (array) $f->errors)); }
		if ($l->product_type == 9) $fk_parent_line = $r;
	}
	$f->update_price(1, 'auto', 0, $mysoc);
	$db->commit();
	$salida['factura'] = $idFactura;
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
	} elseif ($e['op'] === 'enviar') {
		// Botón «Enviar correo» de la ficha: validado o firmado (o PROPOSAL_SENDBYEMAIL_FOR_ALL_STATUS)
		if (!in_array((int) $o->status, array(1, 2), true) && !getDolGlobalString('PROPOSAL_SENDBYEMAIL_FOR_ALL_STATUS')) { $db->rollback(); $falla('Solo se envía validado o firmado'); }
		require_once DOL_DOCUMENT_ROOT.'/core/class/html.formmail.class.php';
		require_once DOL_DOCUMENT_ROOT.'/core/class/CMailFile.class.php';
		// presend: plantilla por defecto y sus variables (card_presend.tpl.php + FormMail::get_form)
		$formmail = new FormMail($db);
		$plantilla = $formmail->getEMailTemplate($db, 'propal_send', $user, $langs, 0, 1, '', 1);
		$topic = is_object($plantilla) && $plantilla->topic ? $plantilla->topic : $langs->transnoentities('SendPropalRef', '__REF__');
		$message = is_object($plantilla) && $plantilla->content ? $plantilla->content : '';
		$sub = getCommonSubstitutionArray($langs, 0, null, $o);
		complete_substitutions_array($sub, $langs, $o, array('mode' => 'formemail'));
		$sub['__SENDEREMAIL_SIGNATURE__'] = $user->signature;
		$subject = make_substitutions($topic, $sub);
		$message = make_substitutions($message, $sub);
		// actions_sendmails.inc.php (fromtype user, receiver, sendto, sendtocc)
		$thirdparty = $o->thirdparty;
		$email_from = dol_string_nospecial($user->getFullName($langs), ' ', array(",")).' <'.$user->email.'>';
		$tmparray = array();
		if (trim($e['paraLibre'] ?? '')) $tmparray[] = trim($e['paraLibre']);
		$sendtoid = array();
		foreach (($e['destinatarios'] ?? array()) as $val) {
			if ($val === 'thirdparty') {
				if (!empty($thirdparty->email)) $tmparray[] = dol_string_nospecial($thirdparty->getFullName($langs), ' ', array(",")).' <'.$thirdparty->email.'>';
			} else {
				$tmparray[] = $thirdparty->contact_get_property((int) $val, 'email');
				$sendtoid[] = (int) $val;
			}
		}
		$sendto = implode(',', $tmparray);
		$sendtocc = trim($e['copia'] ?? '');
		$sendtobcc = getDolGlobalString('MAIN_MAIL_AUTOCOPY_PROPOSAL_TO');
		$actionmsg2 = $langs->transnoentities('MailSentByTo', CMailFile::getValidAddress($email_from, 4, 0, 1), CMailFile::getValidAddress($sendto, 4, 0, 1));
		$sub2 = getCommonSubstitutionArray($langs, 0, null, $o);
		$sub2['__SENDEREMAIL_SIGNATURE__'] = $user->signature;
		$sub2['__EMAIL__'] = $sendto;
		complete_substitutions_array($sub2, $langs, $o, array('mode' => 'formemail'));
		$subject = make_substitutions($subject, $sub2);
		$message = make_substitutions($message, $sub2);
		$nombre = dol_sanitizeFileName($o->ref).'.pdf';
		$trackid = 'pro'.$o->id;
		if (!empty($e['adjuntar'])) $_SESSION['listofnames-'.$trackid] = $nombre;
		$mailfile = new CMailFile($subject, $sendto, $email_from, $message, array(), array(), array(), $sendtocc, $sendtobcc, 0, -1, '', '', $trackid, '', 'standard', '');
		$o->socid = $o->socid;
		$o->sendtoid = $sendtoid;
		$o->actiontypecode = 'AC_OTH_AUTO';
		$o->actionmsg = $message;
		$o->actionmsg2 = $actionmsg2;
		if (getDolGlobalString('MAIN_MAIL_REPLACE_EVENT_TITLE_BY_EMAIL_SUBJECT')) $o->actionmsg2 = $subject;
		$o->trackid = $trackid;
		$o->fk_element = $o->id;
		$o->elementtype = $o->element;
		$o->context['email_msgid'] = $mailfile->msgid;
		$o->email_msgid = $mailfile->msgid;
		$o->email_from = $email_from;
		$o->email_subject = $subject;
		$o->email_to = $sendto;
		$o->email_tocc = $sendtocc;
		$o->email_tobcc = $sendtobcc;
		if ($o->call_trigger('PROPAL_SENTBYMAIL', $user) < 0) { $db->rollback(); $falla(''); }
		$salida['asunto'] = $subject;
		$salida['mensaje'] = $message;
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
