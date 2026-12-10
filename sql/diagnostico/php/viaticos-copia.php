<?php
/**
 * Banco de pruebas (solo para copias): consultas de Gastos y viáticos con la clase real de la API
 * (custom/gastosviaticos/class/api_viaticos.class.php). La llama
 * sql/diagnostico/comparar-viaticos.mts.
 *
 *   COPIA=mercaboy_prueba_viaticos OPERACION='{"accion":"ficha","id":3,"usuario":1}' \
 *     php83 -d date.timezone=UTC viaticos-copia.php
 *
 * Acciones: listado (la consulta base de /listado, sin filtros, por rowid), resumen y ficha, con
 * los permisos del usuario indicado; nuevo, actualizar y borrar (nuevoViatico, actualizarViatico y
 * borrarViatico) con los campos de `post`, como los manda el formulario; gasto, eliminarGasto y
 * eliminarEvidencia (saveGasto, eliminarGasto y eliminarEvidencia), sin archivo: el PHP los guarda
 * en la carpeta real del sitio con move_uploaded_file. Imprime una línea JSON ({error} si la API lanza una
 * excepción). Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
require_once $raiz.'api/class/api.class.php';
require_once $raiz.'includes/restler/framework/Luracast/Restler/RestException.php';
// RestException de Restler necesita el servidor REST; aquí basta con el código y el mensaje.
if (!class_exists('RestException')) {
	class RestException extends Exception { public function __construct($code, $message = '') { parent::__construct($message, (int) $code); } }
}
dol_include_once('/gastosviaticos/class/api_viaticos.class.php');

$user = new User($db);
$user->fetch((int) ($o['usuario'] ?? 1));
$user->getrights();
$api = new ViaticosApi();
$salida = null;
try {
	switch ($o['accion'] ?? '') {
		case 'listado':
			$m = new ReflectionMethod($api, 'sqlBaseListado');
			$m->setAccessible(true);
			$res = $db->query('SELECT t.* FROM (' . $m->invoke($api) . ') AS t ORDER BY t.rowid');
			$salida = array();
			while ($res && $f = $db->fetch_object($res)) $salida[] = $f;
			break;
		case 'resumen':
			$salida = $api->resumen();
			break;
		case 'ficha':
			$salida = $api->ficha((int) $o['id']);
			break;
		case 'nuevo':
		case 'actualizar':
		case 'borrar':
			foreach ((array) ($o['post'] ?? array()) as $k => $v) $_POST[$k] = $_GET[$k] = $v;
			$metodo = array('nuevo' => 'nuevoViatico', 'actualizar' => 'actualizarViatico', 'borrar' => 'borrarViatico')[$o['accion']];
			$salida = $api->$metodo();
			break;
		case 'gasto':
		case 'eliminarGasto':
		case 'eliminarEvidencia':
			// Sin archivo: el PHP los mueve con move_uploaded_file a la carpeta real del sitio.
			foreach ((array) ($o['post'] ?? array()) as $k => $v) $_POST[$k] = $_GET[$k] = $v;
			if ($o['accion'] === 'gasto') $salida = $api->saveGasto();
			elseif ($o['accion'] === 'eliminarEvidencia') $salida = $api->eliminarEvidencia((int) ($o['post']['id'] ?? 0));
			else $api->eliminarGasto(); // imprime su JSON y termina
			break;
		default:
			fwrite(STDERR, "Acción no permitida\n");
			exit(1);
	}
} catch (Throwable $e) {
	$salida = array('error' => $e->getMessage(), 'codigo' => method_exists($e, 'getCode') ? $e->getCode() : 0);
}
echo "\n", json_encode($salida), "\n";
