<?php
/**
 * Banco de pruebas (solo para copias): UNA operación de la ficha de cuentas bancarias de integros
 * (custom/integros/bank/card.php) con el código real: add (Account::create + campos adicionales +
 * categorías), update (regla del uso de integros + Account::update), confirm_update_status
 * (habilitar / deshabilitar: 0 ↔ -1) o confirm_delete (inDocuments + Account::delete). La auditoría
 * global se toma como en la ficha (integrosBancoTabsDesdeHook / trigger BANKACCOUNT_CREATE) y se
 * escribe al terminar el proceso: una operación por proceso. Lo llama comparar-bancos-edicion.mts.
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
$langs->loadLangs(array('main', 'banks', 'bills', 'companies'));
require_once DOL_DOCUMENT_ROOT.'/compta/bank/class/account.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/banco_tabs_cambios.lib.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/integros_lineasbancos.lib.php';

$d = (array) ($o['datos'] ?? array());
$id = (int) ($o['id'] ?? 0);
$salida = array('status' => 1, 'msg' => '', 'id' => $id);
$poner = function (Account $a) use ($d) {
	$a->ref = dol_string_nospecial(trim($d['ref']));
	$a->label = trim($d['etiqueta']);
	$a->type = (int) $d['tipo'];
	$a->status = isset($a->status) ? $a->status : 0;
	$a->rappro = !empty($d['conciliable']) ? 1 : 0;
	$a->url = trim((string) ($d['url'] ?? ''));
	$a->bank = trim((string) ($d['banco'] ?? ''));
	$a->number = trim((string) ($d['numero'] ?? ''));
	$a->bic = trim((string) ($d['bic'] ?? ''));
	$a->iban = trim((string) ($d['iban'] ?? ''));
	$a->address = trim((string) ($d['direccionBanco'] ?? ''));
	$a->proprio = $a->owner_name = trim((string) ($d['titular'] ?? ''));
	$a->owner_address = trim((string) ($d['direccionTitular'] ?? ''));
	$a->owner_zip = trim((string) ($d['codigoPostalTitular'] ?? ''));
	$a->owner_town = trim((string) ($d['ciudadTitular'] ?? ''));
	$a->owner_country_id = (int) ($d['idPaisTitular'] ?? 0);
	$a->account_number = (string) ($d['cuentaContable'] ?? '');
	$a->fk_accountancy_journal = (int) ($d['idDiario'] ?? 0);
	$a->currency_code = trim((string) ($d['moneda'] ?? 'COP'));
	$a->state_id = (int) ($d['idDepartamento'] ?? 0);
	$a->country_id = (int) $d['idPais'];
	$a->min_allowed = (float) ($d['minimoPermitido'] ?? 0);
	$a->min_desired = (float) ($d['minimoDeseado'] ?? 0);
	$a->comment = trim((string) ($d['comentario'] ?? ''));
	$a->array_options['options_tipo_cuenta'] = (string) ($d['uso'] ?? 2);
	$a->array_options['options_medio_pago_dian'] = $d['medioPagoDian'] ?? null;
	$a->array_options['options_tercero_banco'] = $d['idTerceroBanco'] ?? null;
};

$db->begin();
$error = 0;
if ($o['op'] === 'add') {
	$a = new Account($db);
	$poner($a);
	$a->status = 0;
	$a->balance = (float) price2num($d['saldoInicial'] ?? 0);
	[$y, $m, $dd] = array_map('intval', explode('-', $d['fechaSaldo']));
	$a->date_solde = dol_mktime(12, 0, 0, $m, $dd, $y);
	$r = $a->create($user);
	if ($r > 0) { $a->setCategories((array) ($d['categorias'] ?? array())); $salida['id'] = $a->id; }
	else { $error++; $salida['msg'] = $a->error; }
} elseif ($o['op'] === 'update') {
	integrosBancoTabsAuditoria($id);
	$a = new Account($db);
	$a->fetch($id);
	$newTipoCuenta = (string) ($d['uso'] ?? 2);
	if ($a->array_options['options_tipo_cuenta'] != $newTipoCuenta && $newTipoCuenta != 3) {
		$p = MAIN_DB_PREFIX;
		$sql = $newTipoCuenta == 1
			? "SELECT 1 as existe FROM {$p}facture_fourn ff WHERE ff.fk_account = {$id} UNION SELECT 1 FROM {$p}integros_comprobantes_egresos ce WHERE ce.fk_medio_pago = {$id}"
			: "SELECT 1 as existe FROM {$p}facture f WHERE f.fk_account = {$id} UNION SELECT 1 FROM {$p}integros_recibo_caja rc WHERE rc.fk_medio_pago = {$id}";
		$res = $db->query($sql);
		if ($db->num_rows($res) > 0) {
			$error++;
			$salida['msg'] = 'La cuenta bancaria ya está relacionada con uno o varios documentos de tipo '.($newTipoCuenta == 1 ? 'egreso.' : 'ingreso.');
		}
	}
	if (!$error) {
		$a->oldref = $a->ref;
		$poner($a);
		$r = $a->update($user);
		if ($r >= 0) $a->setCategories((array) ($d['categorias'] ?? array()));
		else { $error++; $salida['msg'] = $a->error; }
	}
} elseif ($o['op'] === 'estado') {
	integrosBancoTabsAuditoria($id);
	$a = new Account($db);
	$a->fetch($id);
	$a->status = $a->status == 0 ? -1 : 0;
	if ($a->update($user) <= 0) { $error++; $salida['msg'] = $a->error; }
} elseif ($o['op'] === 'delete') {
	integrosBancoTabsAuditoria($id);
	if (!inDocuments($id)) {
		$a = new Account($db);
		$a->fetch($id);
		if ($a->delete($user) <= 0) { $error++; $salida['msg'] = $a->error; }
	} else {
		$error++;
		$salida['msg'] = 'La cuenta bancaria ya está siendo usada en uno o más documentos.';
	}
}
if ($error) { $db->rollback(); $salida['status'] = 0; } else { $db->commit(); }
echo json_encode($salida, JSON_UNESCAPED_UNICODE), "\n";
