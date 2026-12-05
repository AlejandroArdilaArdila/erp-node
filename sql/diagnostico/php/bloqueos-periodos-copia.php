<?php
/**
 * Banco de pruebas (solo para copias): UNA llamada a BloqueosConfApi de integros
 * (custom/integros/class/api_bloqueosconf.class.php) con el cuerpo JSON y los parámetros GET dados,
 * como la pantalla bloqueos_conf.php. Imprime la respuesta en JSON. Lo llama
 * comparar-bloqueos-periodos.mts.
 *
 *   COPIA=… OPERACION='{"metodo":"postConfigReglas","cuerpo":{…},"get":{…}}'
 *   OPERACION='{"describir":[["2026-09-01","2026-09-30"],…]}' → integrosPeriodoDescribirRango
 *   OPERACION='{"funcion":"integrosPeriodoEjecutarProgramados","args":[]}' → una función de
 *   custom/integros/lib/periodo_bloqueo_gestion.lib.php (los cron: programados, vencidos, verificar)
 *   OPERACION='{"cron":"cierreAutomatico"}' → PeriodoBloqueoCron::cierreAutomatico (salida y código)
 *   OPERACION='{"xlsx":"/ruta/archivo.xlsx"}' → todas las hojas con toArray(null, false, false, false)
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-bloqueos');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
if (DOL_DATA_ROOT !== sys_get_temp_dir().'/documentos-prueba-bloqueos') { fwrite(STDERR, "DOL_DATA_ROOT no quedó aislado\n"); exit(1); }
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$conf->global->INTEGROSPOS_WSS_EXTERNO = 1;
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'admin'));

if (isset($o['describir'])) {
	require_once DOL_DOCUMENT_ROOT.'/libsIntegros/php/periodo_bloqueo.lib.php';
	$r = array();
	foreach ($o['describir'] as $par) $r[] = integrosPeriodoDescribirRango($par[0], $par[1]);
	echo json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

if (isset($o['cron'])) {
	if ($o['cron'] !== 'cierreAutomatico') { fwrite(STDERR, "Cron no permitido\n"); exit(1); }
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/periodo_bloqueo_cron.class.php';
	$cron = new PeriodoBloqueoCron($db);
	$codigo = $cron->cierreAutomatico();
	echo json_encode(array('codigo' => $codigo, 'salida' => $cron->output), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

if (isset($o['xlsx'])) {
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/vendor/autoload.php';
	$libro = \PhpOffice\PhpSpreadsheet\IOFactory::load((string) $o['xlsx']);
	$hojas = array();
	foreach ($libro->getAllSheets() as $hoja) $hojas[$hoja->getTitle()] = $hoja->toArray(null, false, false, false);
	echo json_encode($hojas, JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

if (isset($o['funcion'])) {
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/periodo_bloqueo_gestion.lib.php';
	$permitidas = array('integrosPeriodoEjecutarProgramados', 'integrosPeriodoRebloquearVencidos', 'integrosPeriodoVerificarTodos');
	if (!in_array($o['funcion'], $permitidas, true)) { fwrite(STDERR, "Función no permitida\n"); exit(1); }
	echo json_encode(call_user_func_array($o['funcion'], (array) ($o['args'] ?? array())), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

/** php://input con el cuerpo de la operación (leerCuerpo de la API lo lee de ahí). */
class EntradaPrueba
{
	public static $cuerpo = '';
	private $pos = 0;
	public $context;
	public function stream_open($path, $mode, $options, &$opened) { $this->pos = 0; return true; }
	public function stream_read($n) { $r = substr(self::$cuerpo, $this->pos, $n); $this->pos += strlen($r); return $r; }
	public function stream_eof() { return $this->pos >= strlen(self::$cuerpo); }
	public function stream_stat() { return array(); }
}
EntradaPrueba::$cuerpo = json_encode($o['cuerpo'] ?? new stdClass());

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/RestException.php';
if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_bloqueosconf.class.php';
DolibarrApiAccess::$user = $user;
$api = new BloqueosConfApi();
$_GET = (array) ($o['get'] ?? array());
$metodo = (string) $o['metodo'];
if (!method_exists($api, $metodo)) exit(1);
stream_wrapper_unregister('php');
stream_wrapper_register('php', 'EntradaPrueba');
try {
	$r = $api->$metodo();
} catch (Throwable $e) {
	$r = array('excepcion' => $e->getCode(), 'msg' => $e->getMessage());
}
stream_wrapper_restore('php');
echo json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
