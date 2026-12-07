<?php
/**
 * Banco de pruebas (solo para copias): nota contable de integros como notasContables_form.php.
 *   - Crear y validar: ContabilidadPagos::guardarNotaContable(fecha, líneas, observación) y luego
 *     api_contabilidad validarPago (diferenciador 2: consecutivo, asiento y, con
 *     lib/nota_contable_banco.lib.php, un movimiento de banco por línea en la cuenta de un banco
 *     conciliable).
 *   - {"modificar": id}: modificarPago (vuelve a borrador y borra los movimientos de banco).
 *   - {"validar": id}: validarPago de una nota en borrador.
 *   - {"anular": id}: anularPago_interno(id, 2).
 *
 *   COPIA=mercaboy_prueba_notas_banco_php DOCUMENTOS=/tmp/.../documentos-prueba-notas-banco \
 *     ENTRADA='{"usuario":1,"fecha":"2026-11-15","observacion":"x","lineas":[{"socid":5,"tipo_tercero":2,
 *              "cuentaContable":"11050501","detalle":"d","descripcion":"d","baseGravable":0,
 *              "debito":"100","credito":"0","fk_bank_account":12}, ...]}' php83 nota-contable-copia.php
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

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/AutoLoader.php';
call_user_func(function () {
	$loader = Luracast\Restler\AutoLoader::instance();
	spl_autoload_register($loader);
	return $loader;
});
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_contabilidad.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/contabilidad_pagos.services.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'other', 'errors', 'companies', 'banks'));
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;
$hookmanager->initHooks(array('contabilidadpagos', 'integrosapi', 'globalcard'));

$api = new ContabilidadApi();
if (!empty($e['anular'])) {
	$r = $api->anularPago_interno((int) $e['anular'], 2);
	echo json_encode(array('ok' => (int) ($r['status'] ?? 0) === 1, 'r' => $r)), "\n";
	exit(0);
}
if (!empty($e['modificar'])) {
	$_REQUEST['id'] = $_POST['id'] = (int) $e['modificar'];
	$_REQUEST['diferenciador'] = $_POST['diferenciador'] = 2;
	$r = $api->modificarPago();
	echo json_encode(array('ok' => (int) ($r['status'] ?? 0) === 1, 'r' => $r)), "\n";
	exit(0);
}
$id = (int) ($e['validar'] ?? 0);
if ($id <= 0) {
	$guardado = (new ContabilidadPagos($db))->guardarNotaContable((string) $e['fecha'], $e['lineas'], (string) $e['observacion']);
	if ((int) ($guardado['status'] ?? 1) !== 0) {
		echo json_encode(array('ok' => false, 'paso' => 'guardar', 'r' => $guardado)), "\n";
		exit(0);
	}
	$id = (int) $guardado['idRegistro'];
}
$_REQUEST['id'] = $_POST['id'] = $id;
$_REQUEST['diferenciador'] = $_POST['diferenciador'] = 2;
$r = $api->validarPago();
$ref = $db->getRow("SELECT ref FROM llx_integros_notas_contables WHERE rowid = ".$id);
echo json_encode(array('ok' => (int) ($r['status'] ?? 0) === 1, 'id' => $id, 'ref' => $ref ? $ref->ref : null, 'r' => $r)), "\n";
