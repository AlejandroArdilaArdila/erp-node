<?php
/**
 * Banco de pruebas (solo para copias): UNA petición AJAX de integrospos/admin/domicilios.php
 * (add / update / delete). Ejecuta el bloque AJAX real de la página (se toma del archivo) con la
 * foto de la auditoría config_pos de verdad, registrada al terminar el proceso. El aviso a las cajas
 * (integrospos_wss_emit_domicilios) se reemplaza: escribe tipo y mensaje en AVISO (archivo) en lugar
 * de enviarlo. Lo llama comparar-domicilios.mts.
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
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-domicilios');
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

/** Reemplazo del aviso por socket: tipo y mensaje, a un archivo. */
function integrospos_wss_emit_domicilios(string $type, string $mensaje, $usuarios = 'all'): void
{
	file_put_contents((string) getenv('AVISO'), json_encode(array('tipo' => $type, 'mensaje' => $mensaje), JSON_UNESCAPED_UNICODE));
}

$_SERVER['REQUEST_METHOD'] = 'POST';
$_GET = array('ajax' => '1');
$_POST = array_map('strval', (array) ($o['post'] ?? array()));
$_POST['action'] = (string) $o['action'];
$_POST['ajax'] = '1';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_pos_tabs_cambios.lib.php';
integrosConfigPosTabsDesdePagina('domicilios');

// El bloque AJAX de la página, tal cual
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integrospos/admin/domicilios.php');
$ini = strpos($fuente, 'if (GETPOST(\'ajax\', \'int\') == 1) {');
$fin = strpos($fuente, '// ─── Datos para el select');
if ($ini === false || $fin === false) { fwrite(STDERR, "No se encontró el bloque AJAX\n"); exit(1); }
$bloque = str_replace("header('Content-Type: application/json; charset=utf-8');", '', substr($fuente, $ini, $fin - $ini));
eval($bloque);
