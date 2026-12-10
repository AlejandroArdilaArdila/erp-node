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
$funciones = array('api:setMercanciaRecibida', 'api:setMercanciaAlmacenada', 'sendDataAisleCode', 'updateAisleCodeEdit', 'editAction', 'deletePasillo', 'saveconfiguracion', 'listDatapasillos');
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

ob_start();
if (strpos($funcion, 'api:') === 0) {
	// Método de class/api_bodega.class.php (lo que llama la pantalla por la API REST).
	require_once $raiz.'api/class/api.class.php';
	require_once $raiz.'custom/integrosewm/class/api_bodega.class.php';
	$GLOBALS['user'] = $user;
	$api = new BodegaApi();
	$metodo = substr($funcion, 4);
	$r = isset($p['datos']) ? $api->$metodo($p['datos']) : $api->$metodo();
	ob_end_clean();
	echo json_encode(array('salida' => $r)), "\n";
	exit(0);
}
$r = $funcion === 'listDatapasillos' ? listDatapasillos((string) ($p['almacen'] ?? '')) : $funcion();
$impreso = ob_get_clean();
$salida = is_string($r) && $r !== '' ? $r : $impreso;
echo json_encode(array('salida' => json_decode((string) $salida, true))), "\n";
