<?php
/**
 * Banco de pruebas (solo para copias): imprime, por cada transacción DIAN de las facturas
 * indicadas, el JSON que el envío a la DIAN de Dolibarr mandaría al facturador
 * (integrosJsonDianParaEnvio). OJO: esa función guarda el JSON completado en la transacción.
 *
 *   COPIA=mercaboy_prueba_x IDS=10,11 php83 json-dian-envio.php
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
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/facturacion_dian.lib.php';
$ids = array_filter(array_map('intval', explode(',', (string) getenv('IDS'))));
$tablas = array(MAIN_DB_PREFIX.'facturacione_config_factura_transaccion_dian', MAIN_DB_PREFIX.'facturacione_config_factura_pos_transaccion_dian');
foreach ($tablas as $tabla) {
  $res = $db->query("SELECT rowid, type_code, json_dian, id_dian, fk_factura FROM {$tabla}".($ids ? ' WHERE fk_factura IN ('.implode(',', $ids).')' : '').' ORDER BY rowid');
  while ($res && ($o = $db->fetch_object($res))) {
    $f = (array) $o;
    $f['tabla'] = $tabla;
    $json = integrosJsonDianParaEnvio($f);
    echo json_encode(array('tabla' => $tabla, 'rowid' => (int) $o->rowid, 'fk_factura' => (int) $o->fk_factura, 'json' => $json), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), "\n";
  }
}
