<?php
/**
 * Banco de pruebas (solo para copias): UN guardado de integrospos/admin/setupDatafono.php
 * (action=update: las claves vacías no se cambian; dolibarr_set_const cifra las sensibles) o de
 * imagenesPos.php (save: copia el archivo con su prefijo a DOCUMENTOS/integrospos/images y guarda la
 * constante), con la auditoría config_pos real escrita al terminar el proceso. Sin el aviso a las
 * cajas. Lo llama comparar-datafono-imagenes.mts.
 *
 *   COPIA=… DOCUMENTOS=/tmp/…prueba… OPERACION='{"op":"datafono","post":{…}}' | '{"op":"imagen","campo":"logoImage","archivo":"/ruta"}'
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
$langs->loadLangs(array('main', 'admin', 'integrospos@integrospos'));
require_once DOL_DOCUMENT_ROOT.'/core/lib/admin.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_pos_tabs_cambios.lib.php';
$_SERVER['REQUEST_METHOD'] = 'POST';
if ($o['op'] === 'datafono') {
	$_POST = array_map('strval', (array) $o['post']);
	$_POST['action'] = 'update';
	integrosConfigPosTabsDesdePagina('datafono');
	$campos = array('INTEGROSPOS_DATAFONO_URL_TOKEN' => 'url', 'INTEGROSPOS_DATAFONO_URL_COMPRA' => 'url', 'INTEGROSPOS_DATAFONO_URL_CONSULTA' => 'url',
		'INTEGROSPOS_DATAFONO_USERNAME' => 'text', 'INTEGROSPOS_DATAFONO_PASSWORD' => 'password', 'INTEGROSPOS_DATAFONO_CLIENT_ID' => 'text',
		'INTEGROSPOS_DATAFONO_GRANT_TYPE' => 'text', 'INTEGROSPOS_DATAFONO_CLIENT_SECRET' => 'secret', 'INTEGROSPOS_DATAFONO_CODIGO_COMERCIO' => 'text',
		'INTEGROSPOS_DATAFONO_METODO_PAGO' => 'text', 'INTEGROSPOS_DATAFONO_TIEMPO_VALIDACION' => 'integer');
	$db->begin();
	foreach ($campos as $constname => $tipo) {
		$posted = GETPOST($constname, 'none');
		if (in_array($tipo, array('password', 'secret')) && $posted === '') continue;
		dolibarr_set_const($db, $constname, $posted, 'chaine', 0, '', $conf->entity);
	}
	$db->commit();
} else {
	$_POST = array('action' => 'save');
	integrosConfigPosTabsDesdePagina('imagenes');
	$prefijos = array('logoImage' => array('logo_', 'MAIN_INFO_POS_IMAGE_LOGO'), 'homeImage' => array('home_', 'MAIN_INFO_POS_IMAGE_HOME'), 'otroImage' => array('otro_', 'MAIN_INFO_POS_IMAGE_OTHER'));
	list($prefijo, $const) = $prefijos[$o['campo']];
	$dir = DOL_DATA_ROOT.'/integrospos/images/';
	dol_mkdir($dir);
	$filename = $prefijo.basename($o['archivo']);
	copy($o['archivo'], $dir.$filename);
	dolibarr_set_const($db, $const, $filename, 'chaine', 0, '', $conf->entity);
}
echo json_encode(array('status' => 1)), "\n";
