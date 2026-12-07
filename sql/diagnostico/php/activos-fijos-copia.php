<?php
/**
 * Banco de pruebas (solo para copias): activos fijos de integros (class/api_activosfijos.class.php)
 * como los llama listActivosFijos.js: saveActivoSF (crear o editar, con su cronograma de
 * Depreciacion::guardarCronograma), getActivoByIdSF y getCronogramaSF.
 *
 * La clase se carga con un cambio para correr en CLI: el cuerpo JSON sale de ENTRADA (php://input
 * está vacío en CLI). El resto es el código de integros tal cual; la auditoría la registra integros
 * al terminar el script (integrosAuditoriaTabsCerrar).
 *
 *   COPIA=mercaboy_prueba_af_php ENTRADA='{"usuario":1,"accion":"guardar","cuerpo":{…}}' \
 *     php83 activos-fijos-copia.php
 *
 * Acciones: guardar, ficha, cronograma; guardarInmueble, guardarVehiculo y guardarPoliza
 * (saveInmuebleSF, saveVehiculoSF y savePolizaSF de listInmuebles.js, listVehiculos.js y listPolizas.js). Imprime un JSON {ok, r}. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = sys_get_temp_dir().'/documentos-prueba-activos';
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
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;
DolibarrApiAccess::$user = $user;

$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integros/class/api_activosfijos.class.php');
$fuente = str_replace("file_get_contents('php://input')", "json_encode(\$GLOBALS['__cuerpo'])", $fuente, $n);
if ($n < 1) { fwrite(STDERR, "La clase de integros cambió: revise el banco de pruebas\n"); exit(1); }
$fuente = preg_replace('/^<\?php/', '', $fuente);
eval($fuente);

$GLOBALS['__cuerpo'] = $e['cuerpo'] ?? array();
$api = new ActivosFijosApi();
switch ($e['accion']) {
	case 'guardar': $r = $api->postSaveActivoSF(); break;
	case 'ficha': $r = $api->postGetActivoByIdSF(); break;
	case 'cronograma': $r = $api->postGetCronogramaSF(); break;
	case 'guardarInmueble': $r = $api->postSaveInmuebleSF(); break;
	case 'guardarVehiculo': $r = $api->postSaveVehiculoSF(); break;
	case 'guardarPoliza': $r = $api->postSavePolizaSF(); break;
	default: fwrite(STDERR, "Acción desconocida\n"); exit(1);
}
echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE), "\n";
