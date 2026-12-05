<?php
/**
 * Banco de pruebas de la etapa 2 de promociones: ejecuta en una COPIA de mercaboy, con el código
 * real de integros (class/api_promociones.class.php), una secuencia de operaciones (lanzar,
 * suspender, eliminar) y devuelve en JSON la respuesta de cada una y los productos que recibiría el
 * POS (integrospos_wss_productos_promocion). Lo llama comparar-promociones-estado.mts.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… OPERACIONES='[{"op":"lanzar","id":5}]' \
 *     php83 sql/diagnostico/php/promociones-estado-copia.php
 *
 * Sin avisos reales: el usuario queda sin api_key (integrospos_wss_emit_* no emite sin ella) y los
 * documentos van a una carpeta de prueba fuera de /var/www (ver memoria del banco de pagos).
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
$operaciones = json_decode((string) getenv('OPERACIONES'), true);
if (!is_array($operaciones)) { fwrite(STDERR, "OPERACIONES debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "DOL_DATA_ROOT no quedó en la carpeta de prueba\n"); exit(1); }
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
// Sin api_key: los avisos al socket de integrospos no se envían (los POS reales no se enteran).
$user->api_key = '';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
DolibarrApiAccess::$user = $user;
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_promociones.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integrospos/services/wss_broadcast.services.php';
$api = new PromocionesApi();

$salida = ['operaciones' => [], 'productosPos' => []];
foreach ($operaciones as $o) {
	$id = (int) $o['id'];
	if ($o['op'] === 'productos') {
		$salida['productosPos'][$id] = integrospos_wss_productos_promocion($db, $id);
		continue;
	}
	$_REQUEST = ['id' => $id];
	try {
		if ($o['op'] === 'eliminar') {
			$r = json_decode($api->deletePromotion(), true);
		} else {
			$_REQUEST['status'] = $o['op'] === 'lanzar' ? 2 : 3;
			$r = json_decode($api->updateStatus(), true);
		}
	} catch (Throwable $e) {
		$r = ['status' => 0, 'msg' => 'Excepción: '.$e->getMessage()];
	}
	$salida['operaciones'][] = ['op' => $o['op'], 'id' => $id, 'status' => (int) ($r['status'] ?? 0), 'msg' => (string) ($r['msg'] ?? '')];
}
echo json_encode($salida, JSON_UNESCAPED_UNICODE), "\n";
