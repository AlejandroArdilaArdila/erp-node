<?php
/**
 * Banco de pruebas (solo para copias): UNA petición AJAX de integrospos/admin/carruselPos.php
 * (save_dates / delete) sobre una carpeta de imágenes de prueba (CARPETA, nunca htdocs). Ejecuta el bloque AJAX real de la página (se toma del archivo) con la
 * foto de la auditoría config_pos de verdad, registrada al terminar el proceso. El aviso a las cajas
 * (integrospos_wss_emit) se reemplaza: escribe el evento en AVISO (archivo) en lugar de enviarlo.
 * Lo llama comparar-carrusel.mts.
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
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-carrusel');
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
function integrospos_wss_emit(string $evento, array $datos = [], $usuarios = 'all'): void
{
	file_put_contents((string) getenv('AVISO'), json_encode(array('evento' => $evento, 'datos' => $datos), JSON_UNESCAPED_UNICODE));
}
$carpetaPrueba = (string) getenv('CARPETA');
if ($carpetaPrueba === '' || strpos($carpetaPrueba, '/var/www/') === 0) { fwrite(STDERR, "CARPETA debe ser de prueba\n"); exit(1); }

$_SERVER['REQUEST_METHOD'] = 'POST';
$_GET = array();
$_SESSION['newtoken'] = 'token-prueba';
$_SERVER['PHP_SELF'] = '/custom/integrospos/admin/carruselPos.php';
$_POST = array_map('strval', (array) ($o['post'] ?? array()));
$_POST['action'] = (string) $o['action'];
$_POST['token'] = 'token-prueba';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_pos_tabs_cambios.lib.php';
integrosConfigPosTabsDesdePagina('carrusel');
$action = (string) $o['action'];

// El bloque AJAX de la página, tal cual
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integrospos/admin/carruselPos.php');
$ini = strpos($fuente, '$carouselDir    = ');
$fin = strpos($fuente, '// Render page');
if ($ini === false || $fin === false) { fwrite(STDERR, "No se encontró el bloque AJAX\n"); exit(1); }
$bloque = substr($fuente, $ini, $fin - $ini);
// Las imágenes de la prueba en su carpeta (nunca htdocs) y sin la cabecera HTTP
$bloque = str_replace("\$carouselDir    = DOL_DOCUMENT_ROOT . '/custom/integrospos/frontend/img/carrouselPriceChecker/';", "\$carouselDir = \$carpetaPrueba . '/';", $bloque);
$bloque = str_replace("header('Content-Type: application/json');", '', $bloque);
if (strpos($bloque, '$carouselDir = $carpetaPrueba') === false) { fwrite(STDERR, "No se pudo redirigir la carpeta\n"); exit(1); }
eval($bloque);
