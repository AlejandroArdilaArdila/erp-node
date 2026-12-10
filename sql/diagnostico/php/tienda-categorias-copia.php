<?php
/**
 * Banco de pruebas (solo para copias): ejecuta la página real
 * custom/integrosecommerce/admin/categorias.php como el usuario indicado. Sin "post" la muestra y
 * devuelve sus filas; con post action=save o action=auto devuelve el mensaje. La llama
 * sql/diagnostico/comparar-tienda-categorias.mts. Nunca usar con la base real.
 *
 *   COPIA=mercaboy_prueba_tiendacat_php PETICION='{"usuario":1,"post":{"action":"auto"}}' \
 *     php83 -d date.timezone=UTC tienda-categorias-copia.php
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$post = (array) ($p['post'] ?? array());
if (!in_array($post['action'] ?? '', array('', 'save', 'auto'), true)) { fwrite(STDERR, "Solo save o auto\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-tiendacat');
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
define('NOTOKENRENEWAL', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch((int) ($p['usuario'] ?? 1));
$user->getrights();
// Con dolibarr_main_force_https, main.inc.php redirige (y sale) si no ve HTTPS.
$_SERVER['HTTPS'] = 'on';
$_SERVER['REQUEST_METHOD'] = empty($post) ? 'GET' : 'POST';
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = 'localhost';
$_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = '/custom/integrosecommerce/admin/categorias.php';
$_GET = array();
$_POST = $post;
$_REQUEST = $post;
ob_start();
register_shutdown_function(function () {
	$h = '';
	while (ob_get_level() > 0) {
		$h = ob_get_clean().$h;
	}
	$mensajes = array();
	foreach (array('mesgs', 'warnings', 'errors') as $t) {
		if (!empty($_SESSION['dol_events'][$t])) $mensajes[$t] = array_values($_SESSION['dol_events'][$t]);
	}
	$filas = array();
	preg_match_all('#<tr class="oddeven"><td>(.*?)</td><td class="right">(\d+)</td><td><select name="map\[(\d+)\]"[^>]*data-val="([^"]*)"#s', $h, $m, PREG_SET_ORDER);
	foreach ($m as $f) {
		$filas[] = array('id' => (int) $f[3], 'productos' => (int) $f[2], 'valor' => html_entity_decode($f[4], ENT_QUOTES, 'UTF-8'));
	}
	preg_match_all('#name="map\[(\d+)\]".*?</select></td><td>(<span[^>]*>por nombre</span>)?</td>#s', $h, $a, PREG_SET_ORDER);
	$auto = array();
	foreach ($a as $f) {
		if (!empty($f[2])) $auto[] = (int) $f[1];
	}
	$texto = trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($h), ENT_QUOTES, 'UTF-8')));
	$error = preg_match('/No se pudieron leer las categorías de la tienda: ([^.]*)/u', $texto, $e) ? $e[1] : null;
	$sin = preg_match('/(\d+) categorías con productos no tienen categoría de la tienda/u', $texto, $s) ? (int) $s[1] : 0;
	$prohibido = strpos($texto, 'Access denied') !== false || strpos($texto, 'Acceso denegado') !== false || strpos($texto, 'acceso') !== false && strpos($texto, 'denegado') !== false;
	echo "\n", json_encode(array('mensajes' => $mensajes, 'filas' => $filas, 'auto' => $auto, 'sinAsociar' => $sin, 'error' => $error, 'prohibido' => $prohibido)), "\n";
});
chdir($raiz.'custom/integrosecommerce/admin');
include $raiz.'custom/integrosecommerce/admin/categorias.php';
