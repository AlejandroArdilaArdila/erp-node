<?php
/**
 * Banco de pruebas de la etapa 3 de promociones: ejecuta en una COPIA de mercaboy UNA operación con
 * el código real de integros (class/api_promociones.class.php) como si fuera una petición a la API:
 * savePromotion (crear / editar), updateStatus, delete-prom o duplicarPromocion. Se fija PATH_INFO para que se active la
 * auditoría global por pasos (integrosPromocionTabsDesdeApi), que se escribe al terminar el proceso:
 * por eso va una operación por proceso. Lo llama comparar-promociones-parametros.mts.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… OPERACION='{"op":"guardar",…}' \
 *     php83 sql/diagnostico/php/promociones-parametros-copia.php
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
// Como DolibarrApiAccess::__isAllowed: idioma del usuario (o MAIN_LANG_DEFAULT) con "main" cargado;
// sin esto, las fechas de la auditoría salen en el formato por defecto (24 h) y no en el de es_CO.
$langs->setDefaultLang(empty($user->conf->MAIN_LANG_DEFAULT) ? getDolGlobalString('MAIN_LANG_DEFAULT', 'auto') : $user->conf->MAIN_LANG_DEFAULT);
$langs->loadLangs(array('main'));
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_promociones.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integrospos/services/wss_broadcast.services.php';

$rutas = ['guardar' => 'savePromotion', 'lanzar' => 'updateStatus', 'suspender' => 'updateStatus', 'eliminar' => 'delete-prom', 'duplicar' => 'duplicarPromocion'];
$_SERVER['PATH_INFO'] = '/integros/promociones/'.$rutas[$o['op']];
if ($o['op'] === 'guardar') {
	$_REQUEST = ['action' => $o['action'], 'formulario' => $o['formulario']];
} elseif ($o['op'] === 'duplicar') {
	$_POST = $_REQUEST = ['idPromo' => (int) $o['id'], 'fecha_inicio' => $o['inicio'], 'fecha_final' => $o['fin']];
} else {
	$_REQUEST = ['id' => (int) $o['id']];
	if ($o['op'] !== 'eliminar') $_REQUEST['status'] = $o['op'] === 'lanzar' ? 2 : 3;
}
// La API toma la foto "antes" al construirse (integrosPromocionTabsDesdeApi), como en una petición.
$api = new PromocionesApi();
try {
	if ($o['op'] === 'guardar') $r = $api->savePromotion();
	elseif ($o['op'] === 'eliminar') $r = $api->deletePromotion();
	elseif ($o['op'] === 'duplicar') $r = $api->duplicarPromocion();
	else $r = $api->updateStatus();
	$r = is_string($r) ? json_decode($r, true) : $r;
} catch (Throwable $e) {
	$r = ['status' => 0, 'msg' => 'Excepción: '.$e->getMessage()];
}
echo json_encode(['status' => (int) ($r['status'] ?? 0), 'msg' => (string) ($r['msg'] ?? ''), 'sinCambios' => !empty($r['sinCambios']), 'idPromo' => (int) ($r['idPromo'] ?? 0)], JSON_UNESCAPED_UNICODE), "\n";
// Al salir corre integrosAuditoriaTabsCerrar (register_shutdown_function).
