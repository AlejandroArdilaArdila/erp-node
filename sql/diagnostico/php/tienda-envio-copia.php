<?php
/**
 * Banco de pruebas (solo para copias): el motor de envío real del módulo integrosecommerce
 * (EcommerceSync) contra la tienda falsa. "pendientes" = syncPending (lo que hace la tarea
 * programada); "productos" = syncProducts de los ids (el "Sincronizar" de la pantalla).
 * Lo llama sql/diagnostico/comparar-tienda-envio.mts. Nunca usar con la base real.
 *
 *   COPIA=mercaboy_prueba_envio_php DOCUMENTOS=/tmp/docs PETICION='{"funcion":"pendientes"}' \
 *     php83 -d date.timezone=America/Bogota tienda-envio-copia.php
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$docs = getenv('DOCUMENTOS');
if (!$docs || strpos($docs, 'documentos-prueba') === false) { fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$funcion = (string) ($p['funcion'] ?? '');
if (!in_array($funcion, array('pendientes', 'productos'), true)) { fwrite(STDERR, "Función no permitida\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', $docs);
define('NOSESSION', 1);
define('NOREQUIREHTML', 1);
define('NOREQUIREAJAX', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$conf->product->multidir_output[1] = $docs.'/produit';
$user->fetch(1);
dol_include_once('/integrosecommerce/class/ecommercesync.class.php');
$sync = new EcommerceSync($db);
// La tienda falsa es http: el cliente exige SSL solo con https.
if ($funcion === 'pendientes') {
	$s = $sync->syncPending(240);
} else {
	$s = $sync->syncProducts((array) $p['ids'], !empty($p['forzar']));
}
echo json_encode(array('resumen' => $s, 'error' => $sync->error))."\n";
