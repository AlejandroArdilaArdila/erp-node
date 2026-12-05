<?php
/**
 * Banco de pruebas (solo para copias): UNA acción de integrospos/admin/comisiones.php (guardar o
 * restaurar), con el código real de la página (funciones y bloque de acciones) y la auditoría
 * config_pos real registrada al terminar el proceso. Lo llama comparar-tarifas-pasarelas.mts.
 *
 *   COPIA=… OPERACION='{"action":"guardar","post":{…}}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-tarifas');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'admin', 'integrospos@integrospos'));
require_once DOL_DOCUMENT_ROOT.'/core/lib/admin.lib.php';
$_SERVER['REQUEST_METHOD'] = 'POST';
$_SERVER['PHP_SELF'] = '/custom/integrospos/admin/comisiones.php';
$_GET = array();
$_POST = (array) ($o['post'] ?? array());
$_POST['action'] = (string) $o['action'];
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_pos_tabs_cambios.lib.php';
integrosConfigPosTabsDesdePagina('comisiones');
$action = (string) $o['action'];
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integrospos/admin/comisiones.php');
$ini = strpos($fuente, '$constante = ');
$fin = strpos($fuente, '$tarifas = integrosposTarifasPasarelas();');
if ($ini === false || $fin === false) { fwrite(STDERR, "No se encontró el bloque de acciones\n"); exit(1); }
// Lo que no redirige (error de validación) cae aquí: se informa como rechazo
eval(substr($fuente, $ini, $fin - $ini));
$mensajes = $_SESSION['dol_events']['errors'] ?? array();
echo json_encode(array('ok' => false, 'msg' => implode(' ', (array) $mensajes)), JSON_UNESCAPED_UNICODE), "\n";
