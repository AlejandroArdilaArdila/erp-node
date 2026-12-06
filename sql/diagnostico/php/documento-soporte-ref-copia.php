<?php
/**
 * Banco de pruebas (solo para copias): el consecutivo del documento soporte y de la nota de ajuste
 * de integros (getNextRefCC de custom/integros/lib/integros.lib.php) para cada caso de ENTRADA.
 *
 *   COPIA=mercaboy_prueba_ds_php DOCUMENTOS=/tmp/.../documentos-prueba-ds \
 *     ENTRADA='[{"tipo":0,"resolucion":12}]' php83 documento-soporte-ref-copia.php
 *
 * Imprime [{"ref": "DS8" | -2}, ...]. Nunca usar con la base real.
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

require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/integros.lib.php';
$salida = [];
foreach ($e as $c) {
	$salida[] = ['ref' => getNextRefCC(1, (int) $c['tipo'], (int) $c['resolucion'])];
}
echo json_encode($salida), "\n";
