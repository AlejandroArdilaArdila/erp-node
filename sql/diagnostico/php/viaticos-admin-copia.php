<?php
/**
 * Banco de pruebas (solo para copias): UNA petición a admin/setup.php o admin/permisos.php de
 * custom/gastosviaticos, como el usuario indicado. Lo llama comparar-viaticos-config.mts.
 *
 *   COPIA=mercaboy_prueba_viat_php PETICION='{"pagina":"setup.php","post":{"action":"guardar"}}' \
 *     php83 -d date.timezone=UTC viaticos-admin-copia.php
 *
 * Imprime un JSON: celdas de cada fila de la tabla y los mensajes. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$get = (array) ($p['get'] ?? array());
$post = (array) ($p['post'] ?? array());
$todo = array_merge($get, $post);
$pagina = (string) ($p['pagina'] ?? 'setup.php');
if (!in_array($pagina, array('setup.php', 'permisos.php'), true)) { fwrite(STDERR, "Página no permitida\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-viaticos');
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch((int) ($p['usuario'] ?? 1));
$user->getrights();
$_SERVER['HTTPS'] = 'on';
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = 'localhost';
$_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = '/custom/gastosviaticos/admin/'.$pagina;
$_SERVER['REQUEST_METHOD'] = empty($post) ? 'GET' : 'POST';
$_GET = $get;
$_POST = $post;
$_REQUEST = $todo;

ob_start();
register_shutdown_function(function () {
	$h = '';
	while (ob_get_level() > 0) {
		$h = ob_get_clean().$h;
	}
	preg_match_all('/<tr class="oddeven">(.*?)<\/tr>/s', $h, $tr);
	$tabla = array();
	foreach ($tr[1] as $fila) {
		preg_match_all('/<td[^>]*>(.*?)<\/td>/s', $fila, $td);
		$tabla[] = array_map(function ($c) {
			$c = preg_replace(array('/<select.*?<\/select>/s', '/<script.*?<\/script>/s'), '', $c);
			return trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags(str_replace('<br>', ' | ', $c)), ENT_QUOTES, 'UTF-8')));
		}, $td[1]);
	}
	// llxFooter imprime los mensajes de setEventMessages como $.jnotify("texto", "tipo", ...).
	preg_match_all('/\$\.jnotify\("((?:[^"\\\\]|\\\\.)*)", "(\w+)"/', $h, $j);
	$mensajes = array();
	foreach ($j[1] as $i => $texto) $mensajes[$j[2][$i] === 'error' ? 'errors' : 'mesgs'][] = stripcslashes($texto);
	echo json_encode(array('tabla' => $tabla, 'mensajes' => $mensajes)), "\n";
});
chdir($raiz.'custom/gastosviaticos/admin');
include $pagina;
