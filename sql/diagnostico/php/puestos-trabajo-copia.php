<?php
/**
 * Banco de pruebas (solo para copias): UNA operación de la ficha de puestos de trabajo del ERP
 * clásico (workstation/workstation_card.php) con el código real: add (ref por defecto
 * getNextNumRef como el formulario + Workstation::create con grupos y recursos), update
 * (Workstation::update con los grupos y recursos del formulario), estado (Workstation::setStatus)
 * o delete (Workstation::delete, que no borra si lo usa un producto, una línea de lista de
 * materiales o de orden de fabricación). Lo llama comparar-puestos-trabajo.mts.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… OPERACION='{"op":"add","datos":{…}}' php83 …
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
$langs->loadLangs(array('main', 'mrp', 'errors'));
require_once DOL_DOCUMENT_ROOT.'/workstation/class/workstation.class.php';

$d = (array) ($o['datos'] ?? array());
$id = (int) ($o['id'] ?? 0);
$salida = array('status' => 1, 'msg' => '', 'id' => $id);
// Lo que hace actions_addupdatedelete.inc.php con lo que envía el formulario.
$poner = function (Workstation $w) use ($d) {
	$w->ref = trim((string) ($d['ref'] ?? ''));
	$w->label = trim((string) $d['etiqueta']);
	$w->type = (string) $d['tipo'];
	$w->nb_operators_required = price2num((string) ($d['operarios'] ?? ''));
	$w->thm_operator_estimated = price2num((string) ($d['tarifaOperario'] ?? ''));
	$w->thm_machine_estimated = price2num((string) ($d['tarifaMaquina'] ?? ''));
	if (array_key_exists('grupos', $d)) $w->usergroups = array_map('intval', (array) $d['grupos']);
	if (array_key_exists('recursos', $d)) $w->resources = array_map('intval', (array) $d['recursos']);
};

$db->begin();
$error = 0;
if ($o['op'] === 'add') {
	$w = new Workstation($db);
	$poner($w);
	// El formulario trae la ref por defecto getNextNumRef(); vacía si el usuario la borra.
	if ($w->ref === '') $w->ref = $w->getNextNumRef();
	$w->status = (int) ($d['estado'] ?? 1);
	if (empty($w->label)) { $error++; $salida['msg'] = $langs->trans('ErrorFieldRequired', $langs->transnoentitiesnoconv('Label')); }
	elseif (($r = $w->create($user)) > 0) $salida['id'] = $r;
	else { $error++; $salida['msg'] = $w->error ?: implode(', ', $w->errors); }
} elseif ($o['op'] === 'update') {
	$w = new Workstation($db);
	$w->fetch($id);
	$poner($w);
	if (empty($w->label)) { $error++; $salida['msg'] = $langs->trans('ErrorFieldRequired', $langs->transnoentitiesnoconv('Label')); }
	elseif ($w->update($user) <= 0) { $error++; $salida['msg'] = $w->error ?: implode(', ', $w->errors); }
} elseif ($o['op'] === 'estado') {
	$w = new Workstation($db);
	$w->fetch($id);
	if ($w->setStatus(!empty($o['activo']) ? 1 : 0) <= 0) { $error++; $salida['msg'] = $w->error; }
} elseif ($o['op'] === 'delete') {
	$w = new Workstation($db);
	$w->fetch($id);
	if ($w->delete($user) <= 0) { $error++; $salida['msg'] = $langs->trans($w->error ?: implode(', ', $w->errors)); }
}
if ($error) { $db->rollback(); $salida['status'] = 0; } else { $db->commit(); }
echo json_encode($salida, JSON_UNESCAPED_UNICODE), "\n";
