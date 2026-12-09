<?php
/**
 * Banco de pruebas (solo para copias): depreciaciones del cierre fiscal de integros
 * (class/api_cierrefiscal.class.php, endpoints depreciacion-*) como las llama cierreFiscal.js, y el
 * cronograma de un activo con Depreciacion::guardarCronograma (lo que hace la ficha del activo).
 *
 * La clase se carga con un cambio para correr en CLI: el cuerpo JSON sale de ENTRADA (php://input
 * está vacío en CLI). El resto es el código de integros tal cual.
 *
 *   COPIA=mercaboy_prueba_dep_php ENTRADA='{"usuario":1,"accion":"preview","cuerpo":{"anio":2025}}' \
 *     php83 depreciaciones-copia.php
 *
 * Acciones: cronograma (id del activo), preview, historico, anios, cronogramaActivo,
 * contabilizarPeriodo, revertirPeriodo, unidades. Imprime un JSON {ok, r}. Nunca usar con la base
 * real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = sys_get_temp_dir().'/documentos-prueba-depreciaciones';
@mkdir($documentos, 0700, true);
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/AutoLoader.php';
call_user_func(function () {
	$loader = Luracast\Restler\AutoLoader::instance();
	spl_autoload_register($loader);
	return $loader;
});
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'other', 'errors', 'companies'));
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;
DolibarrApiAccess::$user = $user;
$hookmanager->initHooks(array('integrosapi', 'globalcard'));

if ($e['accion'] === 'cronograma') {
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/depreciacion.class.php';
	$activo = new ActivosFijos($db);
	if ($activo->fetch((int) $e['id']) <= 0) { fwrite(STDERR, "Activo no encontrado\n"); exit(1); }
	$dep = new Depreciacion($db);
	$r = $dep->guardarCronograma($activo, $user);
	echo json_encode(array('ok' => $r > 0, 'r' => $r, 'error' => $dep->error), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integros/class/api_cierrefiscal.class.php');
$fuente = str_replace("file_get_contents('php://input')", "json_encode(\$GLOBALS['__cuerpo'])", $fuente, $n);
if ($n < 1) { fwrite(STDERR, "La clase de integros cambió: revise el banco de pruebas\n"); exit(1); }
$fuente = preg_replace('/^<\?php/', '', $fuente);
$fuente = preg_replace('/^require_once .*$/m', '', $fuente);
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/contabilidad_pagos.services.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/services/asientos_contables.services.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/contabilidad_tabs_cambios.lib.php';
eval($fuente);

$GLOBALS['__cuerpo'] = $e['cuerpo'] ?? array();
$api = new CierrefiscalApi();
switch ($e['accion']) {
	case 'preview': $r = $api->postDepreciacionPreview(); break;
	case 'historico': $r = $api->postDepreciacionHistorico(); break;
	case 'anios': $r = $api->postDepreciacionHistoricoAnios(); break;
	case 'cronogramaActivo': $r = $api->postDepreciacionCronogramaActivo(); break;
	case 'contabilizarPeriodo': $r = $api->postDepreciacionContabilizarPeriodo(); break;
	case 'revertirPeriodo': $r = $api->postDepreciacionRevertirPeriodo(); break;
	case 'unidades': $r = $api->postDepreciacionGuardarUnidades(); break;
	default: fwrite(STDERR, "Acción desconocida\n"); exit(1);
}
echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE), "\n";
