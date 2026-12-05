<?php
/**
 * Banco de pruebas (solo para copias): registra el pago de facturas de cliente con la misma secuencia
 * que la pantalla de pago de integros (custom/integros/facture/paiement.php, action=confirm_paiement)
 * en un pago normal, sin reembolso de nota crédito:
 *   Paiement::create → ContabilidadPagos::guardarPago (recibo de caja) → método de pago del recibo →
 *   consecutivo y validación del recibo (estado 10) → asientos (AsientosContablesServices
 *   'recibo_caja') → Paiement::addPaymentToBank, todo en una transacción.
 * Las líneas se copian de la pantalla; si cambia, este banco debe cambiar con ella.
 *
 * Descuento ("descuentos": {"<facid>": "valor"}, "conceptoDescuento"): NO es el de la pantalla, que
 * modifica la factura ya enviada a la DIAN. Es el descuento financiero que adoptó erp-node
 * (decisión 2026-12-01) armado con las piezas reales de integros: dos líneas libres en el recibo
 * (débito a INTEGROS_CUENTA_DESCUENTO_PAGO_CLIENTE, crédito a la cuenta principal de la factura
 * amarrado a ella) y, tras los asientos, procesarCrucesLineasComprobante, que le registra el cruce
 * a la factura como pago sin banco.
 *
 *   COPIA=mercaboy_prueba_pagos_php DOCUMENTOS=/tmp/.../documentos-prueba ENTRADA='{"usuario":1,"tercero":2,"facturas":{"55":"463900"},
 *     "cuenta":3,"modo":"LIQ","fecha":"2026-12-01","numero":"","nota":"Pago de prueba","cerrar":true}'
 *     php83 pago-factura-copia.php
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
// Los documentos también: Paiement::create regenera el PDF de la factura y, con la carpeta real, lo
// escribía en documents/facture/<ref> de producción (pasó el 2026-12-01; se borró). Carpeta propia,
// fijada ANTES de filefunc.inc.php, que define DOL_DATA_ROOT desde conf.php.
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
define('DOL_DATA_ROOT', $documentos);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia; // conf.php apunta a la base real: se cambia antes de conectar
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "La carpeta de documentos no es la de prueba\n"); exit(1); }

require_once DOL_DOCUMENT_ROOT.'/compta/paiement/class/paiement.class.php';
require_once DOL_DOCUMENT_ROOT.'/compta/facture/class/facture.class.php';
require_once DOL_DOCUMENT_ROOT.'/societe/class/societe.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/contabilidad_pagos.services.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/asientos_contables.services.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/nota_contable_cruces.lib.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'banks', 'companies'));

$socid = (int) $e['tercero'];
$accountId = (int) $e['cuenta'];
[$a, $m, $d] = array_map('intval', explode('-', $e['fecha']));
$datepaye = dol_mktime(12, 0, 0, $m, $d, $a, 'tzuser');
$amounts = array();
foreach ($e['facturas'] as $id => $valor) $amounts[(int) $id] = price2num($valor);
$error = 0;
$salida = array();

$db->begin();
$thirdparty = new Societe($db);
$thirdparty->fetch($socid);
$multicurrency_code = array();
$multicurrency_tx = array();
foreach ($amounts as $key => $value) {
	$tmpinvoice = new Facture($db);
	$tmpinvoice->fetch($key);
	$multicurrency_code[$key] = $tmpinvoice->multicurrency_code;
	$multicurrency_tx[$key] = $tmpinvoice->multicurrency_tx;
}
$paiement = new Paiement($db);
$paiement->datepaye = $datepaye;
$paiement->amounts = $amounts;
$paiement->multicurrency_amounts = array();
$paiement->multicurrency_code = $multicurrency_code;
$paiement->multicurrency_tx = $multicurrency_tx;
$paiement->paiementid = dol_getIdFromCode($db, $e['modo'], 'c_paiement', 'code', 'id', 1);
$paiement->num_payment = (string) ($e['numero'] ?? '');
$paiement->note_private = (string) ($e['nota'] ?? '');
$paiement->fk_account = $accountId;
$paiement->create_by_facture = true;
$paiementid = $paiement->create($user, !empty($e['cerrar']) ? 1 : 0, $thirdparty);
if ($paiementid < 0) { $error++; $salida['error'] = 'Paiement::create: '.$paiement->error.' '.implode(', ', (array) $paiement->errors); }

if (!$error) {
	$servicioPagos = new ContabilidadPagos($db);
	$facturas = array();
	$totalAmount = 0;
	foreach ($amounts as $facid_tmp => $monto_tmp) {
		$monto_tmp = price2num($monto_tmp);
		if ($monto_tmp > 0) { $facturas[(int) $facid_tmp] = $monto_tmp; $totalAmount += $monto_tmp; }
	}
	$observacion = $paiement->note_private;
	$fechaRecibido = $db->idate($datepaye);
	$metodosPagoFacturas = array();
	foreach ($facturas as $facturaId => $monto) {
		$metodosPagoFacturas[] = array('facturaId' => $facturaId, 'metodos' => array(array('facturaId' => $facturaId, 'metodoId' => $accountId, 'valor' => $monto)));
	}
	$entradasLibres = array();
	foreach ((array) ($e['descuentos'] ?? array()) as $facDesc => $valorDesc) {
		$fd = new Facture($db);
		$fd->fetch((int) $facDesc);
		$valorDesc = price2num($valorDesc);
		$concepto = (string) ($e['conceptoDescuento'] ?? '') !== '' ? (string) $e['conceptoDescuento'] : 'Descuento sobre la factura '.$fd->ref;
		$entradasLibres[] = array('cuentaContable' => getDolGlobalString('INTEGROS_CUENTA_DESCUENTO_PAGO_CLIENTE'),
			'detalle' => 'Descuento '.$fd->ref, 'descripcion' => $concepto, 'debito' => $valorDesc, 'credito' => 0);
		$entradasLibres[] = array('cuentaContable' => integrosDocCuentaPrincipal($db, (int) $facDesc, false),
			'detalle' => $fd->ref, 'tipo_detalle' => 'customer_invoice', 'fk_doc' => (int) $facDesc,
			'descripcion' => 'Cruce del descuento con la factura '.$fd->ref, 'debito' => 0, 'credito' => $valorDesc);
	}
	$tipo = 1; // Pago de facturas (como la pantalla)
	$resultGuardar = $servicioPagos->guardarPago(0, $socid, $tipo, $totalAmount, $observacion, $fechaRecibido, null, 0, false, $paiementid, array(), $facturas, $entradasLibres, 1, $metodosPagoFacturas);
	if ($resultGuardar['status'] != 0) { $error++; $salida['error'] = 'guardarPago: '.$resultGuardar['msg'].' '.($resultGuardar['error'] ?? ''); }
	if (!$error) {
		$idRecibo = $resultGuardar['idRegistro'];
		$salida['idRecibo'] = $idRecibo;
		$cuentaContableIngreso = null;
		$res = $db->query("SELECT account_number FROM ".MAIN_DB_PREFIX."bank_account WHERE rowid = ".(int) $accountId);
		if ($res && $db->num_rows($res) > 0) $cuentaContableIngreso = $db->fetch_object($res)->account_number;
		$sql = "INSERT INTO ".MAIN_DB_PREFIX."integros_recibo_caja_metodos_pago (fk_recibo_caja, entity, tms, amount, fk_metodo_pago, cuenta_contable_ingreso) VALUES ("
			.(int) $idRecibo.", 1, '".$db->idate(dol_now())."', ".(float) $totalAmount.", ".(int) $accountId.", "
			.($cuentaContableIngreso ? "'".$db->escape($cuentaContableIngreso)."'" : "NULL").")";
		if (!$db->query($sql)) { $error++; $salida['error'] = 'metodo de pago: '.$db->lasterror(); }
		$res = $db->query("SELECT ref FROM ".MAIN_DB_PREFIX."integros_recibo_caja WHERE rowid = ".(int) $idRecibo);
		if (!$error && $res && $db->num_rows($res)) {
			$ref = $db->fetch_object($res)->ref;
			if ($ref == '' || preg_match('/^[\(]?PROV/i', $ref)) {
				if (isset($conf->global->INTEGROS_RECIBOCAJA_MASCARA)) $ref = get_next_value($db, $conf->global->INTEGROS_RECIBOCAJA_MASCARA, 'integros_recibo_caja', 'ref');
			}
			$salida['refRecibo'] = $ref;
			$sql = "UPDATE ".MAIN_DB_PREFIX."integros_recibo_caja SET ref = '".$db->escape($ref)."', estado = 10, fk_user_modif = ".$user->id.", date_modif = '".date('Y-m-d H:i:s')."' WHERE rowid = ".(int) $idRecibo;
			if ($db->query($sql)) {
				$tercero = new Societe($db);
				$tercero->fetch($socid);
				$clasifTribCliente = (int) $tercero->array_options['options_clasificacion_tributaria'];
				$asientosService = new AsientosContablesServices('recibo_caja', null, $clasifTribCliente, $observacion);
				$r = $asientosService->createAsientosContables2($idRecibo);
				if ($r['status'] != 1) { $error++; $salida['error'] = 'asientos: '.$r['msg']; }
				if (!$error && !empty($entradasLibres)) {
					$rc = $servicioPagos->procesarCrucesLineasComprobante(0, (int) $idRecibo, (string) $ref, (string) $fechaRecibido, $paiement->paiementid);
					if ($rc['status'] != 1) { $error++; $salida['error'] = 'cruces: '.$rc['msg']; }
				}
			} else { $error++; $salida['error'] = 'validar recibo: '.$db->lasterror(); }
		}
	}
}
if (!$error) {
	$result = $paiement->addPaymentToBank($user, 'payment', '(CustomerInvoicePayment)', $accountId, '', '');
	if ($result < 0) { $error++; $salida['error'] = 'addPaymentToBank: '.$paiement->error; }
}
if ($error) { $db->rollback(); } else { $db->commit(); }
$salida['ok'] = !$error;
$salida['idPago'] = $paiementid;
echo json_encode($salida, JSON_UNESCAPED_UNICODE), "\n";
exit($error ? 2 : 0);
