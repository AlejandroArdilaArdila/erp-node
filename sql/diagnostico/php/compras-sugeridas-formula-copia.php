<?php
/**
 * Banco de pruebas (solo para copias): guardar la fórmula de pedido de un proveedor como
 * CompraspendientesApi::saveFormula de integros (custom/integros/class/api_compraspendientes.class.php),
 * sin HTTP (la API lee el cuerpo de php://input): la foto de antes (integrosConfigVariosComprasFormula),
 * el mismo SQL y la auditoría al terminar el proceso (integrosAuditoriaTabsCerrar).
 *
 *   COPIA=mercaboy_prueba_formulas_php DOCUMENTOS=/tmp/.../documentos-prueba-formulas \
 *     ENTRADA='{"usuario":1,"fk_soc":137,"formula":"x1.5"}' php83 compras-sugeridas-formula-copia.php
 *
 * Nunca usar con la base real.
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
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }


$user = new User($db);
$user->fetch((int) ($e['usuario'] ?? 1));
$user->getrights();
$GLOBALS['user'] = $user;
$_SESSION['dol_login'] = $user->login;

$fk_soc  = (int) ($e['fk_soc'] ?? 0);
$formula = (string) ($e['formula'] ?? '');
$allowed = ['x30', 'x1.5', '/4x3', '/4x2.5'];
if (!$fk_soc) { echo json_encode(['ok' => false, 'error' => 'Falta el parámetro fk_soc.']), "\n"; exit(0); }
if ($formula !== '' && !in_array($formula, $allowed)) { echo json_encode(['ok' => false, 'error' => 'Fórmula no válida.']), "\n"; exit(0); }

require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_varios_tabs_cambios.lib.php';
integrosConfigVariosComprasFormula($fk_soc);
$p = MAIN_DB_PREFIX;
if ($formula === '') {
	$sql = "DELETE FROM {$p}informes_proveedor_formula WHERE fk_soc = {$fk_soc}";
} else {
	$f = $db->escape($formula);
	$sql = "INSERT INTO {$p}informes_proveedor_formula (fk_soc, formula) VALUES ({$fk_soc}, '{$f}') ON DUPLICATE KEY UPDATE formula = '{$f}'";
}
if (!$db->query($sql)) { echo json_encode(['ok' => false, 'error' => $db->lasterror()]), "\n"; exit(0); }
echo json_encode(['ok' => true]), "\n";
