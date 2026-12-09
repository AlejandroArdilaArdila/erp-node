<?php
/**
 * Banco de pruebas (solo para copias): importación del PUC desde Excel de integros con su código
 * real. Hace lo mismo que la pantalla de importar de puc_conf.php:
 *  1. La revisión del archivo: la rama importar=1 de src/configuracion/puc_conf.php (y su
 *     esArchivoExcel), sacada del archivo y ejecutada tal cual.
 *  2. Lo que hace el navegador (confPuc.js): los padres a crear (abrirDialogoCrearPadre +
 *     aplicarPadresCreados) y los cambios de tarifa y base en la grilla.
 *  3. api_integrosconf::cargarArchivo con el mismo $_REQUEST que manda confPuc.js.
 * La auditoría la registra integros al terminar el script (integrosAuditoriaTabsCerrar). Único
 * cambio al código: el TRUNCATE del modo completo corre sin revisar llaves foráneas (ver abajo).
 *
 *   COPIA=mercaboy_prueba_pucimp_php ENTRADA='{"usuario":1,"modo":"auxiliares","archivo":"/tmp/…/x.xlsx",
 *     "actualizarNombres":1,"padres":[{"hijo":"11050599","nombres":["CAJA X"]}],
 *     "ajustes":{"11050599":{"base":10,"porcentaje":2.5}}}' php83 puc-importacion-copia.php
 *
 * Imprime un JSON {revision, respuesta}. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = sys_get_temp_dir().'/documentos-prueba-pucimp';
@mkdir($documentos, 0700, true);
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/AutoLoader.php';
call_user_func(function () {
	$loader = Luracast\Restler\AutoLoader::instance();
	spl_autoload_register($loader);
	return $loader;
});
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/vendor/autoload.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$_SESSION['dol_login'] = $user->login;
$GLOBALS['user'] = $user;
DolibarrApiAccess::$user = $user;

// ---------------------------------------------------------------- 1. revisión (puc_conf.php)
$pagina = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integros/src/configuracion/puc_conf.php');
$inicio = strpos($pagina, "} elseif (\$action == '' && \$importar == '1') {");
$fin = strpos($pagina, "// importar=2", $inicio);
$funcion = strpos($pagina, 'function esArchivoExcel(');
if ($inicio === false || $fin === false || $funcion === false) { fwrite(STDERR, "puc_conf.php cambió: revise el banco\n"); exit(1); }
$cuerpo = substr($pagina, $inicio + strlen("} elseif (\$action == '' && \$importar == '1') {"), $fin - $inicio);
$cuerpo = substr($cuerpo, 0, strrpos($cuerpo, '// ═'));
$cuerpo = str_replace(array('IOFactory::', 'Coordinate::'), array('\\PhpOffice\\PhpSpreadsheet\\IOFactory::', '\\PhpOffice\\PhpSpreadsheet\\Cell\\Coordinate::'), $cuerpo);
eval(substr($pagina, $funcion));
$_FILES['archivo'] = array('name' => basename($e['archivo']), 'tmp_name' => $e['archivo'], 'error' => 0);
$_POST['modo_auxiliares'] = $e['modo'] === 'auxiliares' ? '1' : '0';
$revisar = function () use ($cuerpo) {
	global $db, $conf, $user, $langs;
	ob_start();
	eval($cuerpo);
	return ob_get_clean();
};
$salida = $revisar();
$revision = json_decode($salida, true);
if (!is_array($revision)) { echo json_encode(array('revision' => null, 'salida' => $salida), JSON_UNESCAPED_UNICODE), "\n"; exit(0); }
if ((string) $revision['estado'] !== '0') { echo json_encode(array('revision' => $revision, 'respuesta' => null), JSON_UNESCAPED_UNICODE), "\n"; exit(0); }

// ---------------------------------------------------------------- 2. el navegador (confPuc.js)
$data = $revision['data'];
$padresCrear = array();
foreach ($e['padres'] ?? array() as $d) {
	foreach ($data as $fila) {
		if ((string) $fila['codigo'] !== (string) $d['hijo'] || empty($fila['padresFaltantes']) || empty($fila['ancestro'])) continue;
		foreach ($fila['padresFaltantes'] as $i => $f) {
			$padresCrear[$f['codigo']] = array(
				'codigo' => $f['codigo'],
				'nombre' => trim((string) ($d['nombres'][$i] ?? '')) !== '' ? $d['nombres'][$i] : $f['sugerido'],
				'padre' => $i === 0 ? $fila['ancestro'] : $fila['padresFaltantes'][$i - 1]['codigo'],
			);
		}
		break;
	}
}
// aplicarPadresCreados
foreach ($data as &$r) {
	if (empty($r['padresFaltantes']) || empty($r['ancestro']) || $r['repetido'] == '1') continue;
	$completa = true;
	foreach ($r['padresFaltantes'] as $f) if (empty($padresCrear[$f['codigo']])) $completa = false;
	if ($completa) {
		$r['notImport'] = 0;
		$r['padreNuevo'] = 1;
		$r['padre'] = $r['padreDirecto'];
		$r['textPadre'] = $padresCrear[$r['padreDirecto']]['nombre'];
	} else {
		$r['notImport'] = 1;
		$r['padreNuevo'] = 0;
		$r['padre'] = $r['ancestro'];
		$r['textPadre'] = $r['textAncestro'];
	}
}
unset($r);
// Tarifa (%) y base editadas en la grilla
foreach ($data as &$r) {
	$a = $e['ajustes'][(string) $r['codigo']] ?? null;
	if (!$a || $r['notImport'] == '1') continue;
	if (array_key_exists('base', $a)) $r['base'] = $a['base'] ?: 0;
	if (array_key_exists('porcentaje', $a)) $r['porcentaje'] = ($a['porcentaje'] ?: 0) / 100;
}
unset($r);

// ---------------------------------------------------------------- 3. cargarArchivo
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integros/class/api_integrosconf.class.php');
$fuente = preg_replace('/^<\?php/', '', $fuente);
// El TRUNCATE de integros falla en mercaboy por la llave de llx_formatos_exogenas (integros no lo
// revisa y duplica el plan: corrección en pendientes-equipo). Para comparar lo que integros quiere
// hacer, se corre sin revisar llaves; si aun así falla, se anota.
$fuente = str_replace('$db->query("TRUNCATE TABLE ".MAIN_DB_PREFIX."cuentas_contables");', '$db->query("SET FOREIGN_KEY_CHECKS = 0"); if (!$db->query("TRUNCATE TABLE ".MAIN_DB_PREFIX."cuentas_contables")) $GLOBALS["__truncate"] = $db->lasterror(); $db->query("SET FOREIGN_KEY_CHECKS = 1");', $fuente, $nt);
if ($nt !== 1) { fwrite(STDERR, "No se encontró el TRUNCATE de cargarArchivo\n"); exit(1); }
eval($fuente);
$_REQUEST = array(
	'cuentas' => base64_encode(json_encode($data)),
	'modo_auxiliares' => $e['modo'] === 'auxiliares' ? 1 : 0,
	'actualizar_nombres' => (int) ($e['actualizarNombres'] ?? 0),
	'padres_crear' => base64_encode(json_encode($e['modo'] === 'auxiliares' ? array_values($padresCrear) : array())),
);
$api = new IntegrosconfApi();
$respuesta = json_decode($api->cargarArchivo(), true);
$o = $db->fetch_object($db->query("SELECT COUNT(*) AS n FROM ".MAIN_DB_PREFIX."cuentas_contables"));
$depuracion = array('cuentas' => (int) $o->n, 'transaccion' => $db->transaction_opened, 'truncate' => $GLOBALS['__truncate'] ?? null);
echo json_encode(array('revision' => $revision, 'respuesta' => $respuesta, 'depuracion' => $depuracion), JSON_UNESCAPED_UNICODE), "\n";
