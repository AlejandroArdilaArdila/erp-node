<?php
/**
 * Banco de pruebas (solo para copias): guarda la configuración con la página real
 * custom/integrosecommerce/admin/setup.php (action=save) como el usuario indicado, o con
 * {"leer":true} devuelve la clave de API como la lee EcommerceClient::storedKey(). La llama
 * sql/diagnostico/comparar-tienda-config.mts. Nunca usar con la base real.
 *
 *   COPIA=mercaboy_prueba_tiendacfg_php PETICION='{"usuario":1,"post":{...}}' \
 *     php83 -d date.timezone=UTC tienda-config-copia.php
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$post = (array) ($p['post'] ?? array());
if (empty($p['leer']) && ($post['action'] ?? '') !== 'save') { fwrite(STDERR, "Solo action=save\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-tiendacfg');
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
define('NOTOKENRENEWAL', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
if (!empty($p['leer'])) {
	require_once $raiz.'custom/integrosecommerce/class/ecommerceclient.class.php';
	echo "\n", json_encode(array('clave' => EcommerceClient::storedKey())), "\n";
	exit(0);
}
$user->fetch((int) ($p['usuario'] ?? 1));
$user->getrights();
// Con dolibarr_main_force_https, main.inc.php redirige (y sale) si no ve HTTPS.
$_SERVER['HTTPS'] = 'on';
$_SERVER['REQUEST_METHOD'] = 'POST';
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = 'localhost';
$_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = '/custom/integrosecommerce/admin/setup.php';
$_GET = array();
$_POST = $post;
$_REQUEST = $post;
ob_start();
register_shutdown_function(function () {
	$h = '';
	while (ob_get_level() > 0) {
		$h = ob_get_clean().$h;
	}
	// En la línea de comandos headers_list() viene vacío: el guardado se reconoce por su mensaje,
	// que queda en la sesión porque la página redirige y sale sin mostrarlo.
	$mensajes = array();
	foreach (array('mesgs', 'warnings', 'errors') as $t) {
		if (!empty($_SESSION['dol_events'][$t])) $mensajes[$t] = array_values($_SESSION['dol_events'][$t]);
	}
	$texto = trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($h), ENT_QUOTES, 'UTF-8')));
	$errores = array();
	foreach (array('La dirección de la tienda debe empezar por https:// (o http://).') as $e) {
		if (strpos($texto, $e) !== false || in_array($e, $mensajes['errors'] ?? array(), true)) $errores[] = $e;
	}
	$guardado = in_array('Configuración guardada.', $mensajes['mesgs'] ?? array(), true);
	echo "\n", json_encode(array('guardado' => $guardado, 'avisos' => $mensajes['warnings'] ?? array(), 'errores' => $errores)), "\n";
});
chdir($raiz.'custom/integrosecommerce/admin');
include $raiz.'custom/integrosecommerce/admin/setup.php';
