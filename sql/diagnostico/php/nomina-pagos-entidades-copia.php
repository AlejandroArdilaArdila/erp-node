<?php
/**
 * Banco de pruebas (solo para copias): pagar o anular un pago a entidades desde Provisiones con el
 * servicio real de custom/nomina (ProvisionesPagosEntidades::pagar y ::anular).
 *
 *   COPIA=mercaboy_prueba_pagent_php OPERACION='{"metodo":"pagar","year":2026,"month":1,"fk_soc":140,
 *     "fecha":"2026-02-10","metodosPago":[{"metodoId":1,"valor":1000}]}' php83 nomina-pagos-entidades-copia.php
 *
 * Imprime un JSON con la respuesta. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$metodo = (string) ($o['metodo'] ?? '');
if (!in_array($metodo, array('pagar', 'anular'), true)) { fwrite(STDERR, "Método no permitido\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-pagent');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch((int) ($o['usuario'] ?? 1));
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->load('main');

if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;
dol_include_once('/nomina/services/ProvisionesPagosEntidades.service.php');

$_SERVER['REQUEST_METHOD'] = 'POST';
try {
	$s = new ProvisionesPagosEntidades($db);
	if ($metodo === 'pagar') {
		$valor = isset($o['valor']) && $o['valor'] !== '' && $o['valor'] !== null ? (float) $o['valor'] : null;
		$r = $s->pagar((int) ($o['year'] ?? 0), (int) ($o['month'] ?? 0), (int) ($o['fk_soc'] ?? 0), $valor,
			(string) ($o['fecha'] ?? ''), (array) ($o['metodosPago'] ?? array()), $user);
	} else {
		$r = $s->anular((int) ($o['fk_egreso'] ?? 0));
	}
} catch (\Throwable $e) {
	$r = array('excepcion' => $e->getCode(), 'msg' => $e->getMessage());
}
echo json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
