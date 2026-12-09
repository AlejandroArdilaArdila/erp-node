<?php
/**
 * Banco de pruebas (solo para copias): UNA llamada a TurnosApi de custom/nomina
 * (api_turnos.class.php) con el cuerpo en php://input, como la hace turnos.js. Lo llaman los
 * comparadores de turnos de nómina (comparar-nomina-turnos-*.mts).
 *
 *   COPIA=mercaboy_prueba_turnos_n_php OPERACION='{"metodo":"getRoles"}' php83 nomina-turnos-copia.php
 *
 * Imprime un JSON con la respuesta. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$metodos = array('getRoles', 'listConceptos', 'addConcepto', 'updateConcepto', 'deleteConcepto',
	'getTipoNomina', 'semanasMes', 'informeFichaje', 'recargosRotativos', 'confirmarSinFichaje',
	'marcacionesDia', 'abrirPeriodo', 'excesoSemana', 'confirmarExcesoSemana', 'guardarAsignacion',
	'eliminarAsignacion', 'historialCelda', 'toggleVinculo', 'actualizarHorasManual', 'limpiarPeriodo');
$metodo = (string) ($o['metodo'] ?? '');
if (!in_array($metodo, $metodos, true)) { fwrite(STDERR, "Método no permitido\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-turnos-n');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch((int) ($o['usuario'] ?? 1));
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'admin', 'users'));
$conf->global->INTEGROSPOS_WSS_EXTERNO = 1;
/** php://input con el cuerpo de la operación (el resto de php:// se abre normal). */
class EntradaPrueba
{
	public static $cuerpo = '';
	public $context;
	private $pos = 0;
	private $real = null;

	public function stream_open($path, $mode, $options, &$opened)
	{
		if (strtolower($path) === 'php://input') {
			$this->pos = 0;
			return true;
		}
		stream_wrapper_restore('php');
		$this->real = @fopen($path, $mode);
		stream_wrapper_unregister('php');
		stream_wrapper_register('php', 'EntradaPrueba');
		return $this->real !== false;
	}
	public function stream_read($n)
	{
		if ($this->real) return fread($this->real, $n);
		$r = (string) substr(self::$cuerpo, $this->pos, $n);
		$this->pos += strlen($r);
		return $r;
	}
	public function stream_write($d) { return $this->real ? fwrite($this->real, $d) : 0; }
	public function stream_eof() { return $this->real ? feof($this->real) : $this->pos >= strlen(self::$cuerpo); }
	public function stream_stat() { return $this->real ? fstat($this->real) : array(); }
	public function stream_close() { if ($this->real) fclose($this->real); }
	public function stream_flush() { return $this->real ? fflush($this->real) : true; }
	public function stream_set_option($o, $a, $b) { return false; }
}

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/RestException.php';
if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;

$cuerpo = (array) ($o['cuerpo'] ?? array());
EntradaPrueba::$cuerpo = json_encode((object) $cuerpo);
stream_wrapper_unregister('php');
stream_wrapper_register('php', 'EntradaPrueba');
$_SERVER['REQUEST_METHOD'] = 'POST';
$_SERVER['PATH_INFO'] = '/nomina/turnos/'.((string) ($o['ruta'] ?? ''));
register_shutdown_function(function () {
	$c = http_response_code();
	if ($c && $c !== 200) fwrite(STDERR, "HTTP $c\n");
});
try {
	require_once DOL_DOCUMENT_ROOT.'/custom/nomina/class/api_turnos.class.php';
	$api = new TurnosApi();
	$r = $api->$metodo();
} catch (\Throwable $e) {
	$r = array('excepcion' => $e->getCode(), 'msg' => $e->getMessage());
}
echo "\n", json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
