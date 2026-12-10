<?php
/**
 * Banco de pruebas (solo para copias): UNA petición al AJAX real de la configuración del lector
 * (custom/integrostime/admin/dispositivo_ajax.php), como el usuario indicado. La llama
 * sql/diagnostico/comparar-tiempo-lector-config.mts.
 *
 *   COPIA=mercaboy_prueba_lectorcfg_php PETICION='{"usuario":1,"get":{"action":"config"}}' \
 *     php83 -d date.timezone=UTC tiempo-lector-config-copia.php
 *
 * Con {"leer":"INTEGROSTIME_HIKVISION_PASSWORD"} devuelve getDolGlobalString de esa constante
 * (descifrada como la lee el agente). Imprime una línea JSON. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$get = (array) ($p['get'] ?? array());
$post = (array) ($p['post'] ?? array());

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-lectorcfg');
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
define('NOTOKENRENEWAL', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
if (!empty($p['leer'])) {
	echo "\n", json_encode(array('valor' => getDolGlobalString((string) $p['leer']))), "\n";
	exit(0);
}
$user->fetch((int) ($p['usuario'] ?? 1));
$user->getrights();
// Con dolibarr_main_force_https, main.inc.php redirige (y sale) si no ve HTTPS.
$_SERVER['HTTPS'] = 'on';
$_SERVER['REQUEST_METHOD'] = empty($post) ? 'GET' : 'POST';
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = 'localhost';
$_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = '/custom/integrostime/admin/dispositivo_ajax.php';
$_GET = $get;
$_POST = $post;
$_REQUEST = array_merge($get, $post);
// main.inc.php maneja los búferes de salida: se recoge todo al terminar y se imprime el JSON.
ob_start();
register_shutdown_function(function () {
	$h = '';
	while (ob_get_level() > 0) {
		$h = ob_get_clean().$h;
	}
	$lineas = array_values(array_filter(array_map('trim', explode("\n", $h)), 'strlen'));
	echo "\n", (string) end($lineas), "\n";
});
chdir($raiz.'custom/integrostime/admin');
include $raiz.'custom/integrostime/admin/dispositivo_ajax.php';
