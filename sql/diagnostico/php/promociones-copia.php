<?php
/**
 * Banco de pruebas (solo para copias): lo que muestra la pantalla de promociones de integros
 * (PromocionesApi): listado completo (getData con exportar), ficha (getById), historial
 * (getAuditoriaPromo) y resumen por productos (getProductosDePromocion) de cada promoción.
 *
 *   COPIA=mercaboy_prueba_promociones DOCUMENTOS=/tmp/.../documentos-prueba php83 promociones-copia.php
 *
 * Imprime un JSON. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_promociones.class.php';
$api = new PromocionesApi();
$salida = ['listado' => json_decode($api->getData(true), true)['rowData'], 'fichas' => []];
foreach ($salida['listado'] as $p) {
	$id = (int) $p['idPromocion'];
	$_REQUEST['id'] = $id;
	$_REQUEST['idPromo'] = $id;
	$salida['fichas'][$id] = [
		'ficha' => $api->getById(),
		'auditoria' => json_decode($api->getAuditoriaPromo(), true),
		'productos' => json_decode($api->getProductosDePromocion($id), true),
	];
}
echo json_encode($salida, JSON_UNESCAPED_UNICODE), "\n";
