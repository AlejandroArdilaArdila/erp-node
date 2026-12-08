<?php
/**
 * Banco de pruebas (solo para copias): UNA llamada a PerfilApi de custom/nomina (api_perfil.class.php)
 * con el cuerpo JSON en php://input, como la hace perfil.js / user_bank.js, y la auditoría de integros
 * (pestañas 'nomina' / 'banco' de usuarios) registrada al terminar el proceso. Lo llama
 * comparar-nomina-perfil.mts.
 *
 *   COPIA=… OPERACION='{"metodo":"actualizar","ruta":"actualizar","cuerpo":{…},"get":{…}}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$metodos = array('configuracion', 'actualizar', 'agregarLibranza', 'eliminarLibranza', 'liquidaciones',
	'guardarDeducciones', 'getBancosUsuario', 'guardarBancoUsuario', 'eliminarBancoUsuario', 'historial');
$metodo = (string) ($o['metodo'] ?? '');
if (!in_array($metodo, $metodos, true)) { fwrite(STDERR, "Método no permitido\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-nomperfil');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$conf->global->INTEGROSPOS_WSS_EXTERNO = 1;
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'admin', 'users'));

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

if ($metodo === 'historial') {
	// perfil_nomina.php: Liquidador::addUserAction al abrir la pestaña
	require_once DOL_DOCUMENT_ROOT.'/custom/nomina/class/liquidador.class.php';
	$id = (int) ($o['cuerpo']['id'] ?? 0);
	$actualDate = new DateTime();
	(new Liquidador($db))->addUserAction($user->id, "El usuario ".$user->id." consultó Perfil de Nómina de ID: ".$id, $actualDate->format("Y-m-d h:i:s"));
	echo json_encode(array('ok' => true)), "\n";
	exit(0);
}

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/RestException.php';
if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;

EntradaPrueba::$cuerpo = json_encode($o['cuerpo'] ?? new stdClass());
stream_wrapper_unregister('php');
stream_wrapper_register('php', 'EntradaPrueba');
$_SERVER['REQUEST_METHOD'] = $metodo === 'getBancosUsuario' ? 'GET' : 'POST';
$_SERVER['PATH_INFO'] = '/nomina/perfil/'.((string) ($o['ruta'] ?? ''));
$_REQUEST = (array) ($o['get'] ?? array());
$_GET = $_REQUEST;

require_once DOL_DOCUMENT_ROOT.'/custom/nomina/class/api_perfil.class.php';
try {
	$api = new PerfilApi();
	$r = $api->$metodo();
} catch (\Throwable $e) {
	$r = array('excepcion' => $e->getCode(), 'msg' => $e->getMessage());
}
if ($metodo === 'configuracion' && is_array($r)) {
	// Fechas de fetch_optionals (marca de tiempo) como AAAA-MM-DD; sin el PIN
	foreach ($r['options'] as $k => $v) {
		if (is_int($v)) $r['options'][$k] = date('Y-m-d', $v);
	}
	unset($r['options']['options_pin_admin']);
}
echo json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
