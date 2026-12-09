<?php
/**
 * Banco de pruebas (solo para copias): PilaArchivo de custom/nomina (services/PilaArchivo.service.php),
 * como lo usa provisiones_card.php (action pilaTxt y la configuración PILA). Lo llama
 * comparar-nomina-pila.mts.
 *
 *   COPIA=mercaboy_prueba_pila_php OPERACION='{"metodo":"generar","anio":2026,"mes":2}' php83 nomina-pila-copia.php
 *
 * Imprime un JSON con la respuesta. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$metodo = (string) ($o['metodo'] ?? '');
if (!in_array($metodo, array('generar', 'entidadesDelMes', 'guardarConfig', 'config'), true)) { fwrite(STDERR, "Método no permitido\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-pila');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
dol_include_once('/nomina/services/PilaArchivo.service.php');
$p = new PilaArchivo($db);
try {
	if ($metodo === 'generar') $r = $p->generar((int) $o['anio'], (int) $o['mes']);
	elseif ($metodo === 'entidadesDelMes') $r = $p->entidadesDelMes((int) $o['anio'], (int) $o['mes']);
	elseif ($metodo === 'config') $r = PilaArchivo::config();
	else { $p->guardarConfig((array) ($o['codigos'] ?? array()), (array) ($o['cfg'] ?? array())); $r = array('ok' => true); }
	echo json_encode(array('ok' => true, 'r' => $r), JSON_UNESCAPED_UNICODE);
} catch (Throwable $e) {
	echo json_encode(array('ok' => false, 'error' => $e->getMessage()), JSON_UNESCAPED_UNICODE);
}
