<?php
/**
 * Banco de pruebas (solo para copias): UNA petición al AJAX real de Registros de Control de tiempo
 * (custom/integrostime/registros_list_ajax.php), o la página registros_list.php para las tarjetas,
 * como el usuario indicado. Lo llama sql/diagnostico/comparar-tiempo-registros.mts.
 *
 *   COPIA=mercaboy_prueba_tiempo_php PETICION='{"get":{"action":"registros"}}' \
 *     php83 -d date.timezone=UTC tiempo-copia.php
 *
 * Imprime el JSON del AJAX, {"stats": [...]} de registros_list.php o {"tabla": [...]} de
 * horarios_list.php y alertas_list.php. Nunca usar con la base real. Encolar
 * comandos al lector (importar_eventos) se rechaza aquí.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$get = (array) ($p['get'] ?? array());
$post = (array) ($p['post'] ?? array());
$todo = array_merge($get, $post);
$pagina = (string) ($p['pagina'] ?? 'registros_list_ajax.php');
if (!in_array($pagina, array('registros_list_ajax.php', 'registros_list.php', 'horarios_list.php', 'alertas_list.php'), true)) { fwrite(STDERR, "Página no permitida\n"); exit(1); }
if (($todo['action'] ?? '') === 'importar_eventos') { fwrite(STDERR, "Acción no permitida\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-tiempo');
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
$_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = '/custom/integrostime/'.$pagina;
$_SERVER['REQUEST_METHOD'] = empty($post) ? 'GET' : 'POST';
$_GET = $get;
$_POST = $post;
$_REQUEST = $todo;

ob_start();
register_shutdown_function(function () use ($pagina) {
	$h = '';
	while (ob_get_level() > 0) {
		$h = ob_get_clean().$h;
	}
	if ($pagina === 'registros_list_ajax.php') {
		echo "\n", trim($h), "\n";
		return;
	}
	if ($pagina !== 'registros_list.php') {
		// Celdas de cada fila de la tabla (texto).
		preg_match_all('/<tr class="oddeven[^"]*">(.*?)<\/tr>/s', $h, $tr);
		$tabla = array();
		foreach ($tr[1] as $fila) {
			preg_match_all('/<td[^>]*>(.*?)<\/td>/s', $fila, $td);
			$tabla[] = array_map(function ($c) {
				return trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($c), ENT_QUOTES, 'UTF-8')));
			}, $td[1]);
		}
		echo "\n", json_encode(array('tabla' => $tabla)), "\n";
		return;
	}
	// Tarjetas del encabezado: número de cada una.
	preg_match_all('/<span class="it-stat-number">\s*([^<]*?)\s*<\/span>/', $h, $m);
	echo "\n", json_encode(array('stats' => array_map('intval', $m[1]))), "\n";
});
chdir($raiz.'custom/integrostime');
include $pagina;
