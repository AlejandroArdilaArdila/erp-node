<?php
/**
 * Banco de pruebas (solo para copias): el cálculo de Compras sugeridas de integros
 * (custom/integros/class/api_compraspendientes.class.php) con todas las filas (exportando), sin
 * pasar por HTTP. El constructor de la API recrea las vistas view_product_projection_* en la copia.
 *
 *   COPIA=mercaboy_prueba_csug DOCUMENTOS=/tmp/.../documentos-prueba-csug \
 *     ENTRADA='{"usuario":1,"fuente":"pmp","tipoMargen":"rentabilidad","datos":{"periodo":"week"},
 *               "almacenes":[{"id":2,"label":"Bodega","entrepots":[2]}]}' php83 compras-sugeridas-copia.php
 *
 * Sin "almacenes", el cálculo global (_getComprasPendientesData); con ellos, el de
 * _getComprasPendientesDataPorAlmacen. Imprime {"filas":[...]} en JSON. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
define('DOL_DATA_ROOT', $documentos);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }

require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_compraspendientes.class.php';

$user = new User($db);
$user->fetch((int) ($e['usuario'] ?? 1));
$user->getrights();
DolibarrApiAccess::$user = $user;

foreach (['fuente' => 'INTEGROS_COMPRAS_SUGERIDAS_PRECIO', 'tipoMargen' => 'PRECIOS_TIPO_MARGEN'] as $k => $const) {
	if (isset($e[$k])) $conf->global->$const = $e[$k];
}
if (isset($e['ocultarDescodificados'])) $conf->global->INFORMES_OCULTAR_DESCODIFICADOS = $e['ocultarDescodificados'] ? '1' : '0';

$api = new CompraspendientesApi();
$datos = (array) ($e['datos'] ?? []);
if (!empty($e['almacenes'])) {
	$m = new ReflectionMethod($api, '_getComprasPendientesDataPorAlmacen');
	$m->setAccessible(true);
	$r = $m->invoke($api, $datos, true, $e['almacenes']);
} else {
	$m = new ReflectionMethod($api, '_getComprasPendientesData');
	$m->setAccessible(true);
	$r = $m->invoke($api, $datos, true);
}
if (isset($r['error'])) { echo json_encode(['ok' => false, 'error' => $r['error']]), "\n"; exit(0); }
echo json_encode(['ok' => true, 'filas' => $r['rowData']]), "\n";
