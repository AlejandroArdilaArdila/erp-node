<?php
/**
 * Banco de pruebas (solo para copias): certificado de ingresos y retenciones (Formulario 220) de
 * custom/nomina: Certificado220.service.php y PerfilApi::getCertificado220 /
 * generarCertificado220 (api_perfil.class.php). Lo llama comparar-nomina-certificado220.mts.
 *
 *   COPIA=mercaboy_prueba_c220_php OPERACION='{"metodo":"consultar","id":78,"anio":2026}' php83 nomina-certificado220-copia.php
 *
 * Métodos: consultar (GET /certificado220), pdf (POST /certificado220/pdf: estado y error),
 * casillasPdf (las casillas que irían al PDF con las de pantalla), liquidacion (lo que
 * recalcula getLiquidacionContrato para sembrar la fila guardada). Imprime un JSON. Nunca usar con
 * la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$metodo = (string) ($o['metodo'] ?? '');
if (!in_array($metodo, array('consultar', 'pdf', 'casillasPdf', 'liquidacion'), true)) { fwrite(STDERR, "Método no permitido\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-c220');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->load('main');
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

if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;
dol_include_once('/nomina/services/Certificado220.service.php');
dol_include_once('/nomina/class/api_perfil.class.php');

$id = (int) ($o['id'] ?? 0);
$anio = (int) ($o['anio'] ?? 0);
try {
	if ($metodo === 'consultar') {
		$api = new PerfilApi();
		$r = $api->getCertificado220($id, $anio);
	} elseif ($metodo === 'pdf') {
		EntradaPrueba::$cuerpo = json_encode((object) ($o['cuerpo'] ?? array()));
		stream_wrapper_unregister('php');
		stream_wrapper_register('php', 'EntradaPrueba');
		$_SERVER['REQUEST_METHOD'] = 'POST';
		$api = new PerfilApi();
		$res = $api->generarCertificado220();
		stream_wrapper_restore('php');
		$r = array('status' => 200, 'pdf' => substr(base64_decode($res['base64']), 0, 5));
	} elseif ($metodo === 'casillasPdf') {
		// Lo mismo que generarCertificado220 hace con las casillas antes de generar el PDF.
		$s = new Certificado220($db);
		$datos = $s->getDatos($id, $anio);
		foreach ((array) ($o['casillas'] ?? array()) as $n => $valor) {
			if (array_key_exists((int) $n, $datos['casillas'])) $datos['casillas'][(int) $n] = round((float) $valor);
		}
		$r = Certificado220::recalcularTotales($datos['casillas']);
	} else {
		$s = new Certificado220($db);
		$m = new ReflectionMethod('Certificado220', 'getLiquidacionContrato');
		$m->setAccessible(true);
		$r = $m->invoke($s, $id, $anio);
	}
	echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE);
} catch (Throwable $e) {
	$codigo = method_exists($e, 'getCode') ? $e->getCode() : 0;
	echo json_encode(array('ok' => true, 'r' => array('status' => $codigo, 'error' => $e->getMessage())), JSON_UNESCAPED_UNICODE);
}
