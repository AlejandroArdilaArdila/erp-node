<?php
/**
 * Banco de pruebas (solo para copias): "Guardar análisis" y "Eliminar" del historial de Compras
 * sugeridas como CompraspendientesApi::guardarHistorial y deleteHistorial de integros
 * (custom/integros/class/api_compraspendientes.class.php), sin HTTP (la API lee php://input): el mismo
 * cálculo (por reflexión), el mismo INSERT/DELETE y la auditoría al terminar el proceso.
 *
 *   COPIA=mercaboy_prueba_hist_php DOCUMENTOS=/tmp/.../documentos-prueba-hist \
 *     ENTRADA='{"usuario":1,"accion":"guardar","body":{"notas":"x","periodo":"week"}}' php83 compras-sugeridas-historial-copia.php
 *   ENTRADA='{"usuario":1,"accion":"borrar","rowid":5}'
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

require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/api_compraspendientes.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_varios_tabs_cambios.lib.php';

$user = new User($db);
$user->fetch((int) ($e['usuario'] ?? 1));
$user->getrights();
$GLOBALS['user'] = $user;
DolibarrApiAccess::$user = $user;
$api = new CompraspendientesApi();
$p = MAIN_DB_PREFIX;

if (($e['accion'] ?? '') === 'borrar') {
	$rowid = (int) ($e['rowid'] ?? 0);
	integrosAuditoriaTabsIniciar('compras_sugeridas_historial', $rowid, 'historial');
	$db->query("DELETE FROM {$p}informes_compras_historial WHERE rowid = {$rowid}");
	echo json_encode(['ok' => true]), "\n";
	exit(0);
}

$body   = (array) ($e['body'] ?? []);
$notas  = $db->escape(substr($body['notas'] ?? '', 0, 500));
$periodo= $db->escape($body['periodo'] ?? 'week');
$fi     = $db->escape($body['fecha_inicio'] ?? '');
$fd     = $db->escape($body['fecha_fin']    ?? '');
$r = new ReflectionMethod($api, '_resolverAlmacenesFiltroCompras'); $r->setAccessible(true);
$almacenesInfo = $r->invoke($api, $body);
if (!empty($almacenesInfo)) {
	$m = new ReflectionMethod($api, '_getComprasPendientesDataPorAlmacen'); $m->setAccessible(true);
	$datos = $m->invoke($api, $body, true, $almacenesInfo);
} else {
	$m = new ReflectionMethod($api, '_getComprasPendientesData'); $m->setAccessible(true);
	$datos = $m->invoke($api, $body, true);
}
$rows  = $datos['rowData'] ?? [];
$total   = count($rows);
$quiebre = count(array_filter($rows, fn($r) => ($r['urgencia'] ?? '') === 'Quiebre'));
$critico = count(array_filter($rows, fn($r) => ($r['urgencia'] ?? '') === 'Critico'));
$alerta  = count(array_filter($rows, fn($r) => ($r['urgencia'] ?? '') === 'Alerta'));
$ok      = count(array_filter($rows, fn($r) => ($r['urgencia'] ?? '') === 'OK'));
$detalle = json_encode(array_map(fn($r) => [
	'ref' => $r['codigo_producto'], 'nombre' => $r['nombre_producto'], 'stock' => $r['stock_actual'],
	'suger' => $r['sugerencia'], 'urgencia' => $r['urgencia'], 'margen' => $r['margen_ganancia'],
], $rows));
$detalleSafe = $db->escape($detalle);
$fi_sql = $fi ? "'{$fi}'" : "NULL";
$fd_sql = $fd ? "'{$fd}'" : "NULL";
$sql = "INSERT INTO {$p}informes_compras_historial
            (fk_user, fk_soc, nombre_proveedor, periodo, fecha_inicio, fecha_fin,
             total_productos, cnt_quiebre, cnt_critico, cnt_alerta, cnt_ok, notas, detalle)
        VALUES ({$user->id}, NULL, NULL, '{$periodo}', {$fi_sql}, {$fd_sql},
                {$total}, {$quiebre}, {$critico}, {$alerta}, {$ok}, '{$notas}', '{$detalleSafe}')";
if (!$db->query($sql)) { echo json_encode(['ok' => false, 'error' => $db->lasterror()]), "\n"; exit(0); }
$id = $db->last_insert_id("{$p}informes_compras_historial");
integrosAuditoriaTabsIniciar('compras_sugeridas_historial', (int) $id, 'historial', true);
echo json_encode(['ok' => true, 'rowid' => (int) $id]), "\n";
