<?php
/**
 * Banco de pruebas (solo para copias): el cuadre de caja de CierresApi de integrospos
 * (guardarCuadre, cerrarCuadre, abrirCuadre, getLogCuadre, getFacturasPostCuadre) con el cuerpo que
 * arma listCierres.js. Las acciones leen php://input; aquí se sirve el cuerpo de la prueba. La
 * auditoría (integrosPosVariosAuditar) se registra al terminar el script, como al cerrar la petición.
 * Lo llama comparar-cuadre-caja.mts.
 *
 *   COPIA=… ENTRADA='{"usuario":1,"accion":"guardarCuadre","cuerpo":{…},"rowid":13}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = sys_get_temp_dir().'/documentos-prueba-cuadre';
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
require_once DOL_DOCUMENT_ROOT.'/custom/integrospos/class/api_cierres.class.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;
DolibarrApiAccess::$user = $user;

/** php://input con el cuerpo de la prueba (en CLI llega vacío). */
class EntradaPrueba
{
	public static $cuerpo = '';
	private $pos = 0;
	public $context;
	public function stream_open($path, $mode, $options, &$opened) { $this->pos = 0; return $path === 'php://input'; }
	public function stream_read($n) { $r = substr(self::$cuerpo, $this->pos, $n); $this->pos += strlen($r); return $r; }
	public function stream_eof() { return $this->pos >= strlen(self::$cuerpo); }
	public function stream_stat() { return array(); }
}
EntradaPrueba::$cuerpo = json_encode($e['cuerpo'] ?? new stdClass());

$api = new CierresApi();
$accion = (string) $e['accion'];
// Las acciones de escritura responden con echo + exit: su salida es la última línea.
if (in_array($accion, array('guardarCuadre', 'cerrarCuadre', 'abrirCuadre'), true)) {
	echo "\n";
	stream_wrapper_unregister('php');
	stream_wrapper_register('php', 'EntradaPrueba');
	register_shutdown_function(function () { @stream_wrapper_restore('php'); });
	$api->$accion();
	exit;
}
if ($accion === 'getLogCuadre') $r = $api->getLogCuadre((int) $e['rowid']);
elseif ($accion === 'getFacturasPostCuadre') $r = $api->getFacturasPostCuadre((int) $e['rowid']);
else { fwrite(STDERR, "Acción desconocida\n"); exit(1); }
echo "\n", json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
