<?php
/**
 * Banco de pruebas (solo para copias): llama UNA función de custom/integrosewm/lib/pasillos.lib.php
 * (lo que hace src/pasillos/pasillosform.php con cada action) como el usuario indicado. Lo llama
 * comparar-bodega-diseno.mts.
 *
 *   COPIA=mercaboy_prueba_bod_php PETICION='{"funcion":"sendDataAisleCode","post":{...}}' \
 *     php83 -d date.timezone=UTC bodega-copia.php
 *
 * Imprime un JSON con lo que devolvió o imprimió la función. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$funciones = array('api:setMercanciaRecibida', 'api:setMercanciaAlmacenada', 'api:setMercanciaDespachada', 'api:getRemisiones', 'api:listExistencias', 'api:listMovimientos', 'remision:getRemisiones', 'remision:getRemisionDetalles', 'remisionFourn:getRemisionesFourn', 'remisionFourn:getRemisionDetalles', 'clase:validar', 'clase:eliminar', 'clase:crear', 'clase:eliminarLinea', 'cargue:leer', 'cargue:guardar', 'remision:postSaveProducto', 'remisionFourn:postSaveProducto', 'sendDataAisleCode', 'updateAisleCodeEdit', 'editAction', 'deletePasillo', 'saveconfiguracion', 'listDatapasillos');
$funcion = (string) ($p['funcion'] ?? '');
if (!in_array($funcion, $funciones, true)) { fwrite(STDERR, "Función no permitida\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-bodega');
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch((int) ($p['usuario'] ?? 1));
$user->getrights();
$_SERVER['REQUEST_METHOD'] = 'POST';
$_GET = (array) ($p['get'] ?? array());
$_POST = (array) ($p['post'] ?? array());
$_REQUEST = array_merge($_GET, $_POST);
require_once $raiz.'custom/integrosewm/lib/pasillos.lib.php';

/** php://input de prueba para los métodos de la API que leen el cuerpo de la petición. */
class EntradaPrueba
{
	public static $cuerpo = '';
	public $context;
	private $pos = 0;
	public function stream_open($ruta) { return $ruta === 'php://input'; }
	public function stream_read($n) { $r = substr(self::$cuerpo, $this->pos, $n); $this->pos += strlen($r); return $r; }
	public function stream_eof() { return $this->pos >= strlen(self::$cuerpo); }
	public function stream_stat() { return array(); }
}

if (strpos($funcion, 'cargue:') === 0) {
	// class/procesar_remision_xlsx.php (Cargar remisiones): leer el Excel subido o guardar lo que
	// envía la pantalla (remisionHeader e items) por php://input. El script imprime su JSON y sale.
	if ($funcion === 'cargue:leer') {
		$ruta = (string) ($p['archivo'] ?? '');
		$_FILES = array('archivoRemision' => array('name' => basename($ruta), 'tmp_name' => $ruta, 'error' => UPLOAD_ERR_OK, 'size' => filesize($ruta)));
	} else {
		EntradaPrueba::$cuerpo = json_encode($p['cuerpo']);
		stream_wrapper_unregister('php');
		stream_wrapper_register('php', 'EntradaPrueba');
	}
	$GLOBALS['user'] = $user;
	// El script carga main.inc.php (que en consola no sigue): se ejecuta desde el autoload, con el
	// entorno ya cargado por master.inc.php.
	$codigo = file_get_contents($raiz.'custom/integrosewm/class/procesar_remision_xlsx.php');
	$codigo = substr($codigo, strpos($codigo, "if (file_exists(DOL_DOCUMENT_ROOT.'/custom/integrosewm/vendor/autoload.php'))"));
	$codigo = preg_replace('/\?>\s*$/', '', $codigo);
	eval($codigo);
	exit(0);
}
ob_start();
if (strpos($funcion, 'clase:') === 0) {
	// Lo que hace la ficha (src/remisiones/card.php y remisionesFourn/card.php) al confirmar
	// «Validar» (validate sin almacén) o «Eliminar» (delete) sobre class/remision*.class.php.
	$datos = (array) ($p['datos'] ?? array());
	require_once $raiz.'core/lib/functions2.lib.php';
	$entrada = ($datos['tipo'] ?? '') === 'entrada';
	require_once $raiz.'custom/integrosewm/class/'.($entrada ? 'remision_fourn' : 'remision').'.class.php';
	$obj = $entrada ? new RemisionFourn($db) : new Remision($db);
	if (substr($funcion, 6) === 'crear') {
		// card.php, action add: lo que asigna cada ficha antes de create().
		$obj->socid = (int) $datos['socid'];
		$obj->date = dol_mktime(0, 0, 0, (int) substr($datos['fecha'], 5, 2), (int) substr($datos['fecha'], 8, 2), (int) substr($datos['fecha'], 0, 4), 'tzserver');
		if ($entrada) {
			$obj->ref_supplier = (string) ($datos['ref'] ?? '');
		} else {
			$obj->ref_client = $obj->ref_customer = (string) ($datos['ref'] ?? '');
			$obj->note_public = (string) ($datos['notaPublica'] ?? '');
			$obj->note_private = (string) ($datos['notaPrivada'] ?? '');
			$obj->cond_reglement_id = (int) ($datos['cond'] ?? 0);
			$obj->mode_reglement_id = getDolGlobalInt('PREDEFINED_PAYMENT_MODE');
			$obj->multicurrency_code = '';
			$obj->date_echeance = $obj->calculate_date_lim_reglement();
		}
		$obj->fetch_thirdparty();
		$r = $obj->create($user);
		ob_end_clean();
		echo json_encode(array('salida' => array('resultado' => $r, 'error' => $obj->error))), "\n";
		exit(0);
	}
	$obj->fetch((int) $datos['id']);
	if (substr($funcion, 6) === 'eliminarLinea') {
		// card.php, confirm_deleteline: deleteLine y line_order.
		$r = $obj->deleteLine((int) $datos['linea']);
		if ($r > 0) $obj->line_order(true);
		ob_end_clean();
		echo json_encode(array('salida' => array('resultado' => $r, 'error' => $obj->error))), "\n";
		exit(0);
	}
	$obj->fetch_thirdparty();
	$r = substr($funcion, 6) === 'validar' ? $obj->validate($user, '', 0) : $obj->delete($user);
	ob_end_clean();
	echo json_encode(array('salida' => array('resultado' => $r, 'error' => $obj->error))), "\n";
	exit(0);
}
if (strpos($funcion, 'remision') === 0) {
	// Métodos de class/api_remision.class.php y api_remisionFourn.class.php (listado y detalle).
	require_once $raiz.'api/class/api.class.php';
	list($clase, $metodo) = explode(':', $funcion, 2);
	require_once $raiz.'custom/integrosewm/class/api_'.$clase.'.class.php';
	$GLOBALS['user'] = $user;
	$api = $clase === 'remision' ? new RemisionApi() : new RemisionFournApi();
	$r = isset($p['datos']) ? $api->$metodo($p['datos']) : $api->$metodo();
	ob_end_clean();
	echo json_encode(array('salida' => is_string($r) ? json_decode($r, true) : $r)), "\n";
	exit(0);
}
if (strpos($funcion, 'api:') === 0) {
	// Método de class/api_bodega.class.php (lo que llama la pantalla por la API REST).
	require_once $raiz.'api/class/api.class.php';
	require_once $raiz.'custom/integrosewm/class/api_bodega.class.php';
	$GLOBALS['user'] = $user;
	$api = new BodegaApi();
	$metodo = substr($funcion, 4);
	if (isset($p['cuerpo'])) {
		// setMercanciaDespachada lee php://input: se lo da un envoltorio solo durante la llamada.
		EntradaPrueba::$cuerpo = json_encode($p['cuerpo']);
		stream_wrapper_unregister('php');
		stream_wrapper_register('php', 'EntradaPrueba');
		$r = $api->$metodo();
		stream_wrapper_restore('php');
	} else {
		$r = isset($p['datos']) ? $api->$metodo($p['datos']) : $api->$metodo();
	}
	ob_end_clean();
	echo json_encode(array('salida' => $r)), "\n";
	exit(0);
}
$r = $funcion === 'listDatapasillos' ? listDatapasillos((string) ($p['almacen'] ?? '')) : $funcion();
$impreso = ob_get_clean();
$salida = is_string($r) && $r !== '' ? $r : $impreso;
echo json_encode(array('salida' => json_decode((string) $salida, true))), "\n";
