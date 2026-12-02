<?php
/**
 * Banco de pruebas de los productos de una promoción (pasos 4 y 5): ejecuta en una COPIA de mercaboy
 * UNA operación con el código real de integros (class/api_promociones.class.php) como si fuera una
 * petición a la API: procesarProductosPromo (add / remove), actualizarProductosPromo,
 * procesarRegalosProducto (add / remove / updateCantidad) o guardarDescuentoProductosPromo. Se fija
 * PATH_INFO para que se active la auditoría global por pasos, que se escribe al terminar el proceso:
 * por eso va una operación por proceso. Lo llama comparar-promociones-productos.mts.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… OPERACION='{"ruta":"…","post":{…}}' \
 *     php83 sql/diagnostico/php/promociones-productos-copia.php
 *
 * Sin avisos reales: el usuario queda sin api_key y los documentos van a una carpeta de prueba fuera
 * de /var/www.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "DOL_DATA_ROOT no quedó en la carpeta de prueba\n"); exit(1); }
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
$user->api_key = '';
$langs->setDefaultLang(empty($user->conf->MAIN_LANG_DEFAULT) ? getDolGlobalString('MAIN_LANG_DEFAULT', 'auto') : $user->conf->MAIN_LANG_DEFAULT);
$langs->loadLangs(array('main'));
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_promociones.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integrospos/services/wss_broadcast.services.php';

$metodos = [
	'procesarProductosPromo' => 'procesarProductosPromo',
	'actualizarProductosPromo' => 'actualizarProductosPromo',
	'procesarRegalosProducto' => 'procesarRegalosProducto',
	'guardarDescuentoProductosPromo' => 'guardarDescuentoProductosPromo',
];
$ruta = (string) $o['ruta'];
if (!isset($metodos[$ruta])) { fwrite(STDERR, "Ruta desconocida\n"); exit(1); }
$_SERVER['PATH_INFO'] = '/integros/promociones/'.$ruta;
$_POST = (array) ($o['post'] ?? []);
$_REQUEST = $_POST;

/** php://input con el cuerpo JSON de la operación (en CLI viene vacío). */
class EntradaPrueba {
	public static $cuerpo = '';
	private $pos = 0;
	public $context;
	public function stream_open($path, $mode, $options, &$opened) { $this->pos = 0; return $path === 'php://input'; }
	public function stream_read($n) { $r = substr(self::$cuerpo, $this->pos, $n); $this->pos += strlen($r); return $r; }
	public function stream_eof() { return $this->pos >= strlen(self::$cuerpo); }
	public function stream_stat() { return []; }
}
EntradaPrueba::$cuerpo = isset($o['cuerpo']) ? json_encode($o['cuerpo']) : '';
stream_wrapper_unregister('php');
stream_wrapper_register('php', 'EntradaPrueba');
// La API toma la foto "antes" al construirse (integrosPromocionTabsDesdeApi), como en una petición.
$api = new PromocionesApi();
try {
	$r = $api->{$metodos[$ruta]}();
	$r = is_string($r) ? json_decode($r, true) : $r;
} catch (Throwable $e) {
	$r = ['status' => 0, 'msg' => 'Excepción: '.$e->getMessage()];
}
stream_wrapper_restore('php');
echo json_encode(['status' => (int) ($r['status'] ?? 0), 'msg' => strip_tags((string) ($r['msg'] ?? '')), 'avisos' => $r['avisos'] ?? null], JSON_UNESCAPED_UNICODE), "\n";
// Al salir corre integrosAuditoriaTabsCerrar (register_shutdown_function).
