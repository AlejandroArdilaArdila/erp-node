<?php
/**
 * Banco de pruebas (solo para copias): pagar facturas de proveedor con un comprobante de egreso
 * como la pantalla de integros (custom/integros/src/contabilidad/egresos_form.php): action=save
 * (ContabilidadPagos::guardarPago, tipo 1 con facturas y métodos de pago) y después el botón
 * Validar (api_contabilidad validarPago con diferenciador=1: consecutivo, estado 10, asiento
 * certificado_egreso, pagos de Dolibarr, banco y facturas saldadas).
 *
 *   COPIA=mercaboy_prueba_egresos_php DOCUMENTOS=/tmp/.../documentos-prueba-egresos \
 *     ENTRADA='{"usuario":1,"socid":139,"facturas":{"52":"100"},"metodos":[{"metodoId":5,"valor":"100"}],
 *              "fecha":"2026-12-05","observacion":"x"}' php83 egreso-proveedor-copia.php
 *
 * Con "descuentos":{"71":"100000"} arma las líneas del descuento por pronto pago con
 * integrosMovimientosDescuentoPago (lib/descuento_pago.lib.php) y las guarda como líneas libres del
 * egreso. La de la cuenta por pagar va amarrada a la factura (detalle = ref, supplier_invoice: la
 * corrección de erp-node), así integros la cruza con la factura al validar.
 *
 * Con ENTRADA='{"usuario":1,"anular":148}' anula el egreso como el botón Anular de la pantalla
 * (api_contabilidad anularPago con diferenciador=1).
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
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "La carpeta de documentos no es la de prueba\n"); exit(1); }
$conf->global->MAIN_DISABLE_PDF_AUTOUPDATE = 1;

// La API de integros corre sobre Restler.
require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/AutoLoader.php';
call_user_func(function () {
	$loader = Luracast\Restler\AutoLoader::instance();
	spl_autoload_register($loader);
	return $loader;
});
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_contabilidad.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/contabilidad_pagos.services.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/descuento_pago.lib.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'agenda', 'other', 'errors', 'companies', 'banks'));
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;

// Anular (api_contabilidad anularPago, diferenciador 1).
if (!empty($e['anular'])) {
	$_REQUEST['id'] = (int) $e['anular'];
	$_REQUEST['diferenciador'] = 1;
	$_POST['id'] = (int) $e['anular'];
	$_POST['diferenciador'] = 1;
	$api = new ContabilidadApi();
	$r = $api->anularPago();
	echo json_encode(array('ok' => (int) ($r['status'] ?? 0) === 1, 'r' => $r)), "\n";
	exit(0);
}

// 1. Guardar (egresos_form.php action=save → guardarPago).
$servicio = new ContabilidadPagos($db);
// Notas crédito ("notas": {"<id>": "<valor>"}): van en el detalle con las facturas (valor positivo,
// el formulario les pone data-sign -1) y el valor del egreso es lo que sale de los bancos.
$notas = $e['notas'] ?? array();
foreach ($notas as $idNota => $v) $e['facturas'][$idNota] = $v;
$total = 0;
foreach ($e['facturas'] as $v) $total += (float) $v;
$_POST['fact'] = $e['facturas'];
$libres = array();
foreach (($e['descuentos'] ?? array()) as $idFac => $descuento) {
	$d = integrosMovimientosDescuentoPago($db, (int) $idFac, false, (float) $descuento);
	if (!empty($d['status'])) {
		echo json_encode(array('ok' => false, 'paso' => 'descuento', 'r' => $d)), "\n";
		exit(0);
	}
	$ref = $db->getRow("SELECT ref FROM llx_facture_fourn WHERE rowid = ".((int) $idFac))->ref;
	foreach ($d['lineas'] as $l) {
		if ($l['descripcion'] === 'Ajuste neto por descuento') {
			$l['detalle'] = $ref;
			$l['tipo_detalle'] = 'supplier_invoice';
			$l['fk_doc'] = (int) $idFac;
		}
		$libres[] = $l;
	}
}
// Anticipos aplicados ("anticipos": {"<id>": "<valor>"}): el valor del egreso es solo lo que sale
// de los bancos (egresos_form: valorRecibido = suma de los métodos).
$anticipos = $e['anticipos'] ?? array();
$valor = $total;
if (!empty($anticipos) || !empty($notas)) {
	$valor = 0;
	foreach ($e['metodos'] as $m) $valor += (float) $m['valor'];
}
$guardado = $servicio->guardarPago(
	1, (int) $e['socid'], 1, $valor, (string) $e['observacion'], (string) $e['fecha'], null, 0, false,
	null, array(), $e['facturas'], $libres, 2, array(), null, $e['metodos'], $anticipos
);
if ((int) ($guardado['status'] ?? 1) !== 0) {
	echo json_encode(array('ok' => false, 'paso' => 'guardar', 'r' => $guardado)), "\n";
	exit(0);
}
$id = (int) $guardado['idRegistro'];

// 2. Validar (api_contabilidad validarPago, diferenciador 1).
$_REQUEST['id'] = $id;
$_REQUEST['diferenciador'] = 1;
$_POST['id'] = $id;
$_POST['diferenciador'] = 1;
$api = new ContabilidadApi();
$r = $api->validarPago();
$ref = $db->getRow("SELECT ref FROM llx_integros_comprobantes_egresos WHERE rowid = ".$id);
echo json_encode(array('ok' => (int) ($r['status'] ?? 0) === 1, 'id' => $id, 'ref' => $ref ? $ref->ref : null, 'r' => $r)), "\n";
