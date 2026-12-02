<?php
/**
 * Banco de pruebas (solo para copias): UNA petición AJAX de integrospos/admin/comisionMetodo.php
 * (guardar / toggle / eliminar). Ejecuta el bloque AJAX real de la página (se toma del archivo) con la
 * foto de la auditoría config_pos de verdad, registrada al terminar el proceso. El aviso a las cajas
 * (integrospos_wss_emit_comision_metodo) se reemplaza: escribe el evento en AVISO (archivo) en lugar
 * de enviarlo. Lo llama comparar-comision-metodo.mts.
 *
 *   COPIA=… AVISO=/ruta.json OPERACION='{"action":"guardar","post":{…}}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-comision');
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
dol_include_once('/integrospos/lib/comisionMetodo.lib.php');

/** Reemplazo del aviso por socket: el mismo evento y datos, a un archivo. */
function integrospos_wss_emit_comision_metodo(string $type, string $mensaje): void
{
	file_put_contents((string) getenv('AVISO'), json_encode(array(
		'evento' => 'ConfiguracionPOSCambiada', 'tipo' => $type, 'entidad' => 'config',
		'datos' => array('type' => $type, 'mensaje' => $mensaje, 'config' => array('comisionesMetodo' => integrosposComisionMetodoPayloadPos())),
	), JSON_UNESCAPED_UNICODE));
}

$_SERVER['REQUEST_METHOD'] = 'POST';
$_GET = array('ajax' => '1');
$_POST = array_map('strval', (array) ($o['post'] ?? array()));
$_POST['action'] = (string) $o['action'];
$_POST['ajax'] = '1';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_pos_tabs_cambios.lib.php';
integrosConfigPosTabsDesdePagina('comision_metodo');
$tabla = MAIN_DB_PREFIX.'pos_comision_metodo_pago';

// El bloque AJAX de la página, tal cual
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integrospos/admin/comisionMetodo.php');
$ini = strpos($fuente, 'if (GETPOSTINT(\'ajax\') === 1) {');
$fin = strpos($fuente, '// ─── Vista');
if ($ini === false || $fin === false) { fwrite(STDERR, "No se encontró el bloque AJAX\n"); exit(1); }
$bloque = str_replace("header('Content-Type: application/json; charset=utf-8');", '', substr($fuente, $ini, $fin - $ini));
eval($bloque);
