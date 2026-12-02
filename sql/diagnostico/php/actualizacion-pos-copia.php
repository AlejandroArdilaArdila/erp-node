<?php
/**
 * Banco de pruebas (solo para copias): UNA acción de integrospos/admin/actualizacionPos.php
 * (update / notificar). Ejecuta el bloque AJAX real de la página (se toma del archivo) con la
 * foto de la auditoría config_pos de verdad, registrada al terminar el proceso. El aviso a las cajas
 * (integrospos_wss_emit_actualizacion_pos) se reemplaza: escribe el evento en AVISO (archivo) en lugar
 * de enviarlo; la redirección final (iposRedirectWithSwal) escribe el resultado en JSON. Lo llama
 * comparar-actualizacion-pos.mts.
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
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-actualizacion');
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

/** Reemplazo del aviso por socket: el evento, a un archivo. */
function integrospos_wss_emit_actualizacion_pos(string $version, int $build, string $changelog, bool $forzar, $usuarios = 'all', string $evento = 'ActualizacionPOSDisponible'): void
{
	file_put_contents((string) getenv('AVISO'), json_encode(array('evento' => $evento, 'datos' => array('version' => $version, 'build' => $build, 'changelog' => $changelog, 'forzar' => $forzar)), JSON_UNESCAPED_UNICODE));
}

$_SERVER['REQUEST_METHOD'] = 'POST';
$_GET = array();
$_SERVER['PHP_SELF'] = '/custom/integrospos/admin/actualizacionPos.php';
$_POST = array_map('strval', (array) ($o['post'] ?? array()));
$_POST['action'] = (string) $o['action'];
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_pos_tabs_cambios.lib.php';
integrosConfigPosTabsDesdePagina('actualizacion');
$action = (string) $o['action'];

// El bloque AJAX de la página, tal cual
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integrospos/admin/actualizacionPos.php');
$ini = strpos($fuente, '$tableHistorial = ');
$fin = strpos($fuente, '// ─── Vista');
if ($ini === false || $fin === false) { fwrite(STDERR, "No se encontró el bloque AJAX\n"); exit(1); }
$bloque = substr($fuente, $ini, $fin - $ini);
// La redirección con SweetAlert pasa a ser la respuesta en JSON
$bloque = str_replace(
	'header(\'Location: \' . $_SERVER[\'PHP_SELF\'] . \'?swal_icon=\' . rawurlencode($icon) . \'&swal_msg=\' . rawurlencode($msg));',
	'echo json_encode(array(\'icono\' => $icon, \'msg\' => $msg), JSON_UNESCAPED_UNICODE), "\n";',
	$bloque
);
eval($bloque);
