<?php
/**
 * Banco de pruebas (solo para copias): UNA llamada a IntegrosconfApi de integros (saveConfEmpresa,
 * saveConfRepresentante, saveConfContador o saveConfRevisor) con los datos en $_REQUEST, como el
 * formulario de integros_global_conf.php, y la auditoría config_integros real registrada al terminar
 * el proceso. Lo llama comparar-configuracion-general.mts.
 *
 *   COPIA=… OPERACION='{"metodo":"saveConfEmpresa","datos":{…}}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-confgeneral');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
// Nunca emitir a las cajas reales desde la copia
$conf->global->INTEGROSPOS_WSS_EXTERNO = 1;
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'admin', 'integrospos@integrospos'));
require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/RestException.php';
if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_integrosconf.class.php';
DolibarrApiAccess::$user = $user;
$api = new IntegrosconfApi();
$_REQUEST = (array) ($o['datos'] ?? array());
$_POST = $_REQUEST;
$metodo = (string) $o['metodo'];
if (!in_array($metodo, array('saveConfEmpresa', 'saveConfRepresentante', 'saveConfContador', 'saveConfRevisor'), true)) exit(1);
$r = $api->$metodo();
echo json_encode(array('ok' => (int) ($r['status'] ?? 0) === 1, 'msg' => (string) ($r['msg'] ?? '')), JSON_UNESCAPED_UNICODE), "\n";
