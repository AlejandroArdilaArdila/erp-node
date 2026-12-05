<?php
/**
 * Banco de pruebas (solo para copias): UNA llamada a la API real de integros de la pestaña Costos y
 * utilidad (custom/integros/class/api_costosfactura.class.php: save, delete, tipoCrear, tipoEditar,
 * tipoEstado, tipoEliminar) como administrador, con su auditoría global (escrita al terminar el
 * proceso) y el evento de agenda de la factura. Lo llama comparar-costos-factura.mts.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… OPERACION='{"metodo":"save","post":{…}}' php83 …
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
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'agenda'));
require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/RestException.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_costosfactura.class.php';
$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST = (array) ($o['post'] ?? array());
$api = new CostosfacturaApi();
try {
	$r = call_user_func(array($api, $o['metodo']));
} catch (Throwable $e) {
	$r = array('status' => 'error', 'msg' => $e->getMessage());
}
echo json_encode(array('status' => $r['status'] ?? 'error', 'msg' => $r['msg'] ?? ''), JSON_UNESCAPED_UNICODE), "\n";
