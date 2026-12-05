<?php
/**
 * Banco de pruebas (solo para copias): UN guardado de Configuración del POS de integrospos
 * (custom/integrospos/admin/pos.php, action=saveconfig desde la vista de edición, donde también se
 * envían los sí/no) con el código real: sanitización GETPOST por tipo, dolibarr_set_const, la
 * reasignación de la cola del socket al cambiar INTEGROSPOS_WSS_API_KEY y la auditoría global
 * (integrosConfigPosTabsDesdePagina('configuracion'), escrita al terminar el proceso). Sin el aviso
 * a las cajas (POS_SETUP_MODIFY). Lo llama comparar-configuracion-pos.mts.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… OPERACION='{"valores":{…}}' php83 …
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
require_once DOL_DOCUMENT_ROOT.'/custom/integrospos/services/wss_broadcast.services.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_pos_tabs_cambios.lib.php';

// Tipos de $arrayofparameters (pos.php), en su orden y con sus condiciones
$tipos = array(
	'SELECCIONAR_CAJA' => 'yesno', 'VENTAS_SIN_STOCK' => 'yesno', 'FOOTERLEGAL' => 'textarea', 'FOOTERGRATITUD' => 'textarea',
	'FIDELIZACION' => 'yesno', 'IMPRIMIR_RESUMEN_VENTA_EN_PEDIDO' => 'yesno', 'NOTAS_DE_CREDITOS_TIPO_BORRADOR' => 'yesno',
);
if (getDolGlobalString('FIDELIZACION') == 1) {
	$tipos += array('PARIEDAD' => 'integer', 'MINIMO_COMPRA' => 'integer', 'VIGENCIA_DIAS' => 'integer');
}
$tipos += array(
	'TIEMPO_SEGUNDOS_ALERTAS' => 'integer', 'DOMICILIOS' => 'yesno', 'SUCURSALES' => 'yesno', 'CREAR_PRODUCTOS' => 'yesno',
	'EDITAR_PRECIOS' => 'yesno', 'CORREGIR_PRECIO_POS' => 'yesno', 'CLIENTE_PREDETERMINADO' => 'clientePre',
	'BUSQUEDA_CODIGO_CLIENTE_defecto_documento' => 'yesno', 'MOSTRAR_IMAGENES' => 'yesno', 'LEER_CODIGO_BARRA_COMPLETO' => 'yesno',
	'MASK_CODIGO' => 'mask', 'MASK_ENTRADA_SALIDAS' => 'string', 'ALTO_FILAS' => 'integer', 'CIERRE_CAJA_POS' => 'yesno',
	'CIERRE_CAJA_ERP' => 'yesno', 'CIERRE_CAJA_DETALLADO' => 'yesno', 'CAJA_CIERRE_EFECTIVO' => 'yesno', 'NOTIFICACIONES_WSS' => 'yesno',
	'INTENTOS_SINCRONIZACION_SOCKET' => 'integer', 'INTEGROSPOS_WSS_API_KEY' => 'password', 'POS_PEDIDOS_ESPERA' => 'select',
	'PDF_COMPARAR_POS_ERP' => 'yesno', 'CATEGORIA_INFORME_CIERRE' => 'select', 'DETALLAR_PRODUCTOS_IMPRESION_FACTURA' => 'yesno',
	'MOSTRAR_DESCUENTO_CONFIRMACION' => 'yesno', 'IMPRIMIR_TIRILLA_PACK_SEPARADO' => 'yesno', 'IMPRIMIR_DESCUENTO_SEPARADO' => 'yesno',
	'REGISTROS_VENTAS' => 'integer', 'REGISTROS_VENTAS_CLIENTE' => 'integer', 'CREAR_CLIENTES' => 'yesno', 'PRINT_LABELS' => 'yesno',
	'ELECTRONICA_POS' => 'yesno', 'POS_TERMINOS_PAGO_DEFAULT' => 'paymentterms', 'FACTURA_ELECTRONICA' => 'yesno', 'FACTURA_POS' => 'yesno',
	'FACTURA_BORRADOR' => 'yesno', 'CONTABILIZAR_FACTURAS_BORRADOR' => 'yesno', 'APLICAR_RETENCIONES' => 'yesno',
	'POS_FACTURA_PREDETERMINADA' => 'invoicetype',
);
if (getDolGlobalString('PRODUIT_MULTIPRICES') == 1) $tipos['NIVEL_PRECIO_PIN'] = 'pricelvl';
$tipos['TIPO_APLICACION_PROMOCIONES'] = 'select';

$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST = array_map('strval', (array) ($o['valores'] ?? array()));
$_POST['action'] = 'saveconfig';
integrosConfigPosTabsDesdePagina('configuracion');

$sanitizeMap = array('yesno' => 'int', 'integer' => 'int', 'clientePre' => 'int', 'paymentterms' => 'int', 'invoicetype' => 'nohtml',
	'pricelvl' => 'nohtml', 'select' => 'int', 'string' => 'nohtml', 'mask' => 'nohtml', 'textarea' => 'restricthtml', 'password' => 'alphanohtml');
$anterior = getDolGlobalString('INTEGROSPOS_WSS_API_KEY');
$error = 0;
foreach ($tipos as $constname => $tipo) {
	if ($tipo === 'yesno' && !isset($_POST[$constname])) continue;
	if (!isset($_POST[$constname])) continue; // el formulario de edición los envía todos; aquí solo los del caso
	$newval = GETPOST($constname, $sanitizeMap[$tipo]);
	if ($newval === false || $newval === null) continue;
	if (dolibarr_set_const($db, $constname, $newval, 'chaine', 0, '', $conf->entity) < 0) $error++;
}
$msg = '';
if (!$error && getDolGlobalString('INTEGROSPOS_WSS_API_KEY') !== $anterior) {
	$n = integrospos_wss_reasignar_cola();
	$msg = $n >= 0 ? $n.' reasignados' : 'API key sin usuario activo';
}
echo json_encode(array('status' => $error ? 0 : 1, 'msg' => $msg)), "\n";
