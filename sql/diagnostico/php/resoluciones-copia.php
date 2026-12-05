<?php
/**
 * Banco de pruebas (solo para copias): UNA acción de custom/integros/admin/setupFacturacion.php
 * (actionadd / actionmodify / activate / disable / confirm_delete) con su mismo SQL (incluido el
 * 'null' entre comillas de los campos vacíos) y la auditoría global real
 * (integrosConfigTabsDesdePagina('facturacion_N'), escrita al terminar el proceso).
 * Lo llama comparar-resoluciones.mts.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… OPERACION='{"op":"add","tipo":1,"datos":{…}}' php83 …
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'admin', 'integros@integros'));
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_integros_tabs_cambios.lib.php';

$id = (int) $o['tipo'];
$tabname = array(1 => 'facturacione_config_invoice', 2 => 'facturacione_config_invoice_pos', 3 => 'facturacione_config_creditnote',
	4 => 'facturacione_config_debitnote', 5 => 'facturacione_config_cuenta_cobro', 6 => 'facturacione_config_creditnote_pos',
	7 => 'facturacione_config_invoice_borrador', 8 => 'facturacione_config_creditnote_borrador', 9 => 'facturacione_config_creditnote_cuenta_cobro');
$tabfieldinsert = array(
	1 => "prefijo,resolucion,clave_tecnica,tipo_factura,de,a,fecha_desde,fecha_hasta", 2 => "prefijo,resolucion,clave_tecnica,tipo_factura,de,a,fecha_desde,fecha_hasta",
	3 => "prefijo,resolucion,clave_tecnica,tipo_factura,de,a,fecha_desde,fecha_hasta", 4 => "prefijo,resolucion,tipo_factura,de,a,fecha_desde,fecha_hasta",
	5 => "prefijo,resolucion,tipo_factura,de,a,fecha_desde,fecha_hasta", 6 => "prefijo,resolucion,clave_tecnica,tipo_factura,de,a,fecha_desde,fecha_hasta",
	7 => "prefijo,resolucion,clave_tecnica,tipo_factura,de,a,fecha_desde,fecha_hasta,info_qr", 8 => "prefijo,resolucion,clave_tecnica,tipo_factura,de,a",
	9 => "prefijo,resolucion,tipo_factura,de,a,fecha_desde,fecha_hasta");
$tabla = MAIN_DB_PREFIX.$tabname[$id];
$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST['action'] = $o['op'];
integrosConfigTabsDesdePagina('facturacion_'.$id);

$d = (array) ($o['datos'] ?? array());
$salida = array('status' => 1, 'msg' => '', 'id' => (int) ($o['id'] ?? 0));
if ($o['op'] === 'add' || $o['op'] === 'modify') {
	if (trim((string) ($d['prefijo'] ?? '')) === '') {
		$salida = array('status' => 0, 'msg' => 'prefijo', 'id' => 0);
	} else {
		$campos = $valores = $sets = array();
		foreach (explode(',', $tabfieldinsert[$id]) as $campo) {
			$v = isset($d[$campo]) ? (string) $d[$campo] : '';
			if ($v === '') $valor = 'null';
			elseif ($campo === 'fecha_desde' || $campo === 'fecha_hasta') {
				list($y, $m, $dd) = explode('-', $v);
				$valor = $db->idate(dol_mktime(0, 0, 0, (int) $m, (int) $dd, (int) $y));
			} else $valor = $db->escape($v);
			$campos[] = "`{$campo}`";
			$valores[] = "'{$valor}'";
			$sets[] = "`{$campo}` = '{$valor}'";
		}
		$sql = $o['op'] === 'add'
			? "INSERT INTO {$tabla}(".implode(', ', $campos).") VALUES( ".implode(', ', $valores)." )"
			: "UPDATE {$tabla} SET ".implode(', ', $sets)." WHERE rowid = '".((int) $o['id'])."'";
		if (!$db->query($sql)) $salida = array('status' => 0, 'msg' => $db->lasterror(), 'id' => 0);
		elseif ($o['op'] === 'add') $salida['id'] = $db->last_insert_id($tabla);
	}
} elseif ($o['op'] === 'activate' || $o['op'] === 'disable') {
	$db->query("UPDATE {$tabla} SET estado = ".($o['op'] === 'activate' ? 1 : 0)." WHERE rowid='".((int) $o['id'])."'");
} elseif ($o['op'] === 'confirm_delete') {
	if (!$db->query("DELETE from {$tabla} WHERE rowid='".((int) $o['id'])."'")) $salida = array('status' => 0, 'msg' => $db->lasterror(), 'id' => 0);
}
echo json_encode($salida), "\n";
