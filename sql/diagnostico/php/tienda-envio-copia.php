<?php
/**
 * Banco de pruebas (solo para copias): el motor de envío real del módulo integrosecommerce
 * (EcommerceSync) contra la tienda falsa. "pendientes" = syncPending (lo que hace la tarea
 * programada); "productos" = syncProducts de los ids (el "Sincronizar" de la pantalla);
 * "cliente" = syncCustomer; "promociones" = syncPromotion de cada id; "activas" = las activas de
 * promociones.php; "borrar" = deletePromotion.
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
if (!in_array($funcion, array('pendientes', 'productos', 'cliente', 'promociones', 'activas', 'borrar'), true)) { fwrite(STDERR, "Función no permitida\n"); exit(1); }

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
} elseif ($funcion === 'productos') {
	$s = $sync->syncProducts((array) $p['ids'], !empty($p['forzar']));
} elseif ($funcion === 'cliente') {
	$s = $sync->syncCustomer((string) $p['elemento'], (int) $p['id']);
} elseif ($funcion === 'borrar') {
	$s = $sync->deletePromotion((int) $p['id']);
} else {
	if ($funcion === 'activas') {
		$p['ids'] = array();
		$rq = $db->query("SELECT rowid FROM ".MAIN_DB_PREFIX."integros_promociones WHERE status = 2 AND discount_type = 1 AND (date_end IS NULL OR DATE(date_end) >= CURDATE()) ORDER BY rowid");
		while ($rq && ($o = $db->fetch_object($rq))) {
			$p['ids'][] = (int) $o->rowid;
		}
	}
	$s = array();
	foreach ((array) $p['ids'] as $id) {
		$s[(int) $id] = $sync->syncPromotion((int) $id);
	}
}
echo json_encode(array('resumen' => $s, 'error' => $sync->error))."\n";
