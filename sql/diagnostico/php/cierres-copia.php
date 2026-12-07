<?php
/**
 * Banco de pruebas (solo para copias, solo lectura): CierresApi::getCierres de integrospos con el
 * cuerpo que arma listCierres.js. getCierres lee php://input; aquí se sirve ENTRADA en su lugar.
 * Lo llama comparar-aperturas-cierres.mts.
 *
 *   COPIA=… ENTRADA='{"skip":0,"take":1000,"agrupado":true,…}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$entrada = (string) getenv('ENTRADA');
if (!is_array(json_decode($entrada, true))) { fwrite(STDERR, "ENTRADA debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-cierres');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/RestException.php';
if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integrospos/class/api_cierres.class.php';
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
EntradaPrueba::$cuerpo = $entrada;
$api = new CierresApi();
stream_wrapper_unregister('php');
stream_wrapper_register('php', 'EntradaPrueba');
try {
	$r = $api->getCierres();
} finally {
	stream_wrapper_restore('php');
}
unset($r['sql'], $r['params']);
echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE), "\n";
