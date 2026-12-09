<?php
/**
 * Banco de pruebas (solo para copias): UNA petición a custom/integrosecommerce/productos.php (la
 * página real, con su listado y sus acciones), como el usuario indicado. Lo llama
 * comparar-tienda-productos.mts.
 *
 *   COPIA=mercaboy_prueba_tienda_php PETICION='{"get":{"estado":"todos"},"post":{}}' \
 *     php83 -d date.timezone=America/Bogota tienda-productos-copia.php
 *
 * Imprime un JSON: ids de la página (toselect), total de la lista, texto del resumen y redirección.
 * Nunca usar con la base real. Las acciones que llaman a la tienda (sync, syncpending, sincronizar,
 * reenviar_imagenes) se rechazan aquí.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$get = (array) ($p['get'] ?? array());
$post = (array) ($p['post'] ?? array());
$todo = array_merge($get, $post);
foreach (array('action', 'massaction') as $k) {
	if (in_array($todo[$k] ?? '', array('sync', 'syncpending', 'sincronizar', 'reenviar_imagenes'), true)) {
		fwrite(STDERR, "Acción que llama a la tienda: no permitida\n");
		exit(1);
	}
}

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-tienda');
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
$_SERVER['REQUEST_URI'] = $_SERVER['PHP_SELF'] = '/custom/integrosecommerce/productos.php';
$_SERVER['REQUEST_METHOD'] = empty($post) ? 'GET' : 'POST';
// Navegador en Colombia: main.inc.php abre una sesión nueva (sin dol_tz_string) y dol_print_date
// con 'tzuserrel' cae a esta constante.
$conf->global->MAIN_DOLIBARR_USER_TIMEZONE = 'America/Bogota';
$_GET = $get;
$_POST = $post;
$_REQUEST = $todo;

ob_start();
register_shutdown_function(function () {
	$h = '';
	while (ob_get_level() > 0) {
		$h = ob_get_clean().$h;
	}
	$redir = null;
	foreach (headers_list() as $x) {
		if (stripos($x, 'Location:') === 0) $redir = trim(substr($x, 9));
	}
	preg_match_all('/name="toselect\[\]" value="(\d+)"/', $h, $m);
	preg_match('/<div class="info">(.*?)<\/div>/s', $h, $i);
	preg_match('/totalnboflines[^>]*>\s*\(?(\d+)\)?/', $h, $t);
	echo json_encode(array(
		'ids' => array_map('intval', $m[1]),
		'total' => isset($t[1]) ? (int) $t[1] : null,
		'resumen' => isset($i[1]) ? trim(preg_replace('/\s+/', ' ', strip_tags(str_replace('<br>', ' | ', $i[1])))) : null,
		'redireccion' => $redir,
		'mensajes' => $_SESSION['dol_events'] ?? null,
	)), "\n";
});
chdir($raiz.'custom/integrosecommerce');
include 'productos.php';
