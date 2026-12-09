<?php
/**
 * Banco de pruebas (solo para copias): validar y contabilizar una liquidación de nómina, o revertir su
 * contabilización, con la API real de custom/nomina (NominaApi::generatePayrollAccountingEntries, que
 * con simular=1 hace todo y lo deshace, y NominaApi::revertirContabilidadNomina), o separar una
 * liquidación por centro de costo (separarPorCentroCostoPrevia y separarPorCentroCosto), o el egreso
 * de nómina (registrarEgresoNomina, con "cuerpo", y anularEgresosNomina).
 *
 *   COPIA=mercaboy_prueba_asnom_php OPERACION='{"metodo":"generatePayrollAccountingEntries","id":3}' \
 *     php83 nomina-contabilizar-copia.php
 *
 * Imprime un JSON con la respuesta. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$metodo = (string) ($o['metodo'] ?? '');
if (!in_array($metodo, array('generatePayrollAccountingEntries', 'revertirContabilidadNomina',
	'separarPorCentroCostoPrevia', 'separarPorCentroCosto', 'registrarEgresoNomina', 'anularEgresosNomina'), true)) {
	fwrite(STDERR, "Método no permitido\n");
	exit(1);
}

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-asnom');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch((int) ($o['usuario'] ?? 1));
$user->getrights();
$langs->setDefaultLang('es_CO');

if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;
require_once DOL_DOCUMENT_ROOT.'/custom/nomina/class/api_nomina.class.php';

$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST = array('id' => (int) ($o['id'] ?? 0));
if (!empty($o['simular'])) $_POST['simular'] = 1;
try {
	$api = new NominaApi();
	if ($metodo === 'registrarEgresoNomina') $r = $api->registrarEgresoNomina((array) ($o['cuerpo'] ?? array()));
	else $r = strpos($metodo, 'separar') === 0 ? $api->$metodo(array('id' => (int) $o['id'])) : $api->$metodo();
} catch (\Throwable $e) {
	$r = array('excepcion' => $e->getCode(), 'msg' => $e->getMessage());
}
echo json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
