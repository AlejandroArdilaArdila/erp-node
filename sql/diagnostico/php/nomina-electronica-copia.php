<?php
/**
 * Banco de pruebas (solo para copias): documentos de nómina electrónica sin firmar de
 * custom/nomina (Liquidador::getPreXml con formato=json, el que usa la grilla del envío a la DIAN).
 * Lo llama comparar-nomina-electronica.mts.
 *
 *   COPIA=mercaboy_prueba_ne OPERACION='{"anio":2026,"mes":2,"get":{"primas":"yes"}}' php83 nomina-electronica-copia.php
 *
 * Imprime un JSON con una fila por empleado y su XML en texto. Nunca usar con la base real.
 *
 * La clase se carga desde su fuente con dos cambios, para que la prueba no tenga efectos fuera
 * de la copia: getTrm no consulta la TRM en superfinanciera.gov.co (el valor no va al XML) y
 * fetchAllByMonth cambia sql_mode en la sesión y no con SET GLOBAL en el servidor compartido.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-ne');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->load('main');

$fuente = file_get_contents($raiz.'custom/nomina/class/liquidador.class.php');
$cambios = array(
	'class Liquidador extends' => 'class LiquidadorPrueba extends',
	'class LiquidadorLine' => 'class LiquidadorLinePrueba',
	'SET GLOBAL sql_mode' => 'SET SESSION sql_mode',
	'public function getTrm(){' => "public function getTrm(){ return (object) array('value' => '0');",
);
foreach ($cambios as $de => $a) {
	if (substr_count($fuente, $de) !== 1) { fwrite(STDERR, "La fuente cambió: $de\n"); exit(1); }
	$fuente = str_replace($de, $a, $fuente);
}
eval('?>'.$fuente);

$_GET = array('year' => (string) (int) $o['anio'], 'month' => (string) (int) $o['mes'], 'formato' => 'json', 'type' => 'normal');
// Opciones de la pantalla del PHP (primas, primassemester, cesantias, interescesantias)
foreach ((array) ($o['get'] ?? array()) as $k => $v) $_GET[(string) $k] = (string) $v;
try {
	$l = new LiquidadorPrueba($db);
	$filas = $l->getPreXml(null);
	$r = array();
	foreach ((array) $filas as $f) {
		$f['xml'] = base64_decode($f['xml']);
		$r[] = $f;
	}
	echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE);
} catch (Throwable $e) {
	echo json_encode(array('ok' => false, 'error' => $e->getMessage()), JSON_UNESCAPED_UNICODE);
}
