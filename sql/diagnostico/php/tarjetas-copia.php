<?php
/**
 * Banco de pruebas (solo para copias): retenciones de tarjetas de integros
 * (class/api_retencionestarjetas.class.php) como las llama retencionesTarjetas.js.
 *
 * La clase se carga con dos cambios para correr en CLI: el archivo «subido» es una ruta normal
 * (is_uploaded_file falla fuera de una petición HTTP) y el cuerpo JSON de postRed sale de ENTRADA
 * (php://input está vacío en CLI). El resto es el código de integros tal cual.
 *
 *   COPIA=mercaboy_prueba_tarjetas_php DOCUMENTOS=/tmp/.../documentos-prueba-tarjetas \
 *     ENTRADA='{"usuario":1,"accion":"revisar","post":{"fk_red":1,"mapeo":"{...}"},
 *               "archivo":{"ruta":"/tmp/.../liq.csv","nombre":"liq.csv"}}' php83 tarjetas-copia.php
 *
 * Acciones: red (cuerpo), redEliminar, leer, revisar, pendiente, cargues (anio), cargueAnular.
 * Imprime un JSON {ok, r} o {ok:false, codigo, error}. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "La carpeta de documentos no es la de prueba\n"); exit(1); }
if (strpos((string) $conf->integros->dir_output, $documentos) !== 0) { fwrite(STDERR, "dir_output fuera de la carpeta de prueba\n"); exit(1); }

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/AutoLoader.php';
call_user_func(function () {
	$loader = Luracast\Restler\AutoLoader::instance();
	spl_autoload_register($loader);
	return $loader;
});
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'bills', 'other', 'errors', 'companies', 'banks'));
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;
DolibarrApiAccess::$user = $user;
$hookmanager->initHooks(array('contabilidadpagos', 'integrosapi', 'globalcard'));

// La clase de integros con los dos cambios para CLI (ver arriba).
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integros/class/api_retencionestarjetas.class.php');
$fuente = str_replace("!is_uploaded_file(\$_FILES['archivo']['tmp_name'])", "!is_file(\$_FILES['archivo']['tmp_name'])", $fuente, $n1);
$fuente = str_replace("file_get_contents('php://input')", "json_encode(\$GLOBALS['__cuerpo'])", $fuente, $n2);
if ($n1 !== 1 || $n2 !== 1) { fwrite(STDERR, "La clase de integros cambió: revise el banco de pruebas\n"); exit(1); }
$fuente = preg_replace('/^<\?php/', '', $fuente);
$fuente = preg_replace('/^\s*use Luracast\\\\Restler\\\\RestException;\s*$/m', '', $fuente);
$fuente = str_replace('RestException', '\\Luracast\\Restler\\RestException', $fuente);
eval($fuente);

$_POST = (array) ($e['post'] ?? array());
$GLOBALS['__cuerpo'] = $e['cuerpo'] ?? array();
if (!empty($e['archivo'])) {
	$_FILES['archivo'] = array('tmp_name' => $e['archivo']['ruta'], 'name' => $e['archivo']['nombre']);
}
$api = new RetencionestarjetasApi();
try {
	switch ($e['accion']) {
		case 'red': $r = $api->postRed(); break;
		case 'redEliminar': $r = $api->postRedEliminar(); break;
		case 'leer': $r = $api->postLeer(); break;
		case 'revisar': $r = $api->postRevisar(); break;
		case 'pendiente': $r = $api->postPendiente(); break;
		case 'cargues': $r = $api->getCargues((int) ($e['anio'] ?? 0)); break;
		case 'cargueAnular': $r = $api->postCargueAnular(); break;
		default: throw new Exception('Acción desconocida');
	}
	echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE), "\n";
} catch (\Luracast\Restler\RestException $x) {
	echo json_encode(array('ok' => false, 'codigo' => $x->getCode(), 'error' => $x->getMessage()), JSON_UNESCAPED_UNICODE), "\n";
}
