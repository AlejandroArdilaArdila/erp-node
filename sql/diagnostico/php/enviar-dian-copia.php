<?php
/**
 * Banco de pruebas (solo para copias): corre el envío a la DIAN real de Dolibarr
 * (custom/integros/scripts/enviarFacturasDian.php) contra una copia de la base. La URL del
 * facturador sale de FACTURACIONE_MYPARAM8 de la copia: el comparador la apunta a un
 * facturador falso local. Nunca usar con la base real.
 *
 *   COPIA=mercaboy_prueba_envio_php php83 enviar-dian-copia.php
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia; // conf.php apunta a la base real: se cambia antes de conectar
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$url = (string) getDolGlobalString('FACTURACIONE_MYPARAM8');
if (strpos($url, 'http://127.0.0.1:') !== 0) { fwrite(STDERR, "FACTURACIONE_MYPARAM8 de la copia no es el facturador falso\n"); exit(1); }
$argv = array('enviarFacturasDian.php');
require '/var/www/erp-mercaboy/erp/scripts/dian/enviarFacturasDian.php';
