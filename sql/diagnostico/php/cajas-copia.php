<?php
/**
 * Banco de pruebas (solo para copias): UNA llamada a CajasApi de integrospos (postCaja, putCaja,
 * postCajaToggle o deleteCaja), con la auditoría config_pos real registrada al terminar el proceso.
 * INTEGROSPOS_WSS_EXTERNO se activa en memoria para que los triggers CAJA_* no emitan a las cajas
 * reales (el aviso lo prueba la spec). Lo llama comparar-cajas.mts.
 *
 *   COPIA=… OPERACION='{"op":"post|put|toggle|delete","id":5,"datos":{…}}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-cajas');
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
require_once DOL_DOCUMENT_ROOT.'/custom/integrospos/class/api_cajas.class.php';
DolibarrApiAccess::$user = $user;
$api = new CajasApi();
try {
	switch ($o['op']) {
		case 'post': $r = $api->postCaja($o['datos']); break;
		case 'put': $r = $api->putCaja((int) $o['id'], $o['datos']); break;
		case 'toggle': $r = $api->postCajaToggle((int) $o['id']); break;
		default: $r = $api->deleteCaja((int) $o['id']);
	}
	echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE), "\n";
} catch (\Luracast\Restler\RestException $e) {
	echo json_encode(array('ok' => false, 'msg' => $e->getMessage(), 'code' => $e->getCode()), JSON_UNESCAPED_UNICODE), "\n";
}
