<?php
/**
 * Banco de pruebas (solo para copias): una acción de la ficha de pedidos de venta de integros
 * (custom/integros/src/commande/card.php) por proceso, con las mismas llamadas que la ficha y la
 * foto de auditoría que toma su hook (ordercard) antes de la acción; el motor de integros guarda
 * los cambios al terminar el script:
 *   validar      action=confirm_validate   CommandeIntegros::valid (sin bodega: stock en factura)
 *   borrador     action=confirm_modif      CommandeIntegros::setDraft
 *   cerrar       action=confirm_shipped    Commande::cloture
 *   anular       action=confirm_cancel     Commande::cancel
 *   reabrir      action=reopen             Commande::set_reopen (sin ORDER_REOPEN_TO_DRAFT)
 *   facturado    action=classifybilled     Commande::classifyBilled
 *   nofacturado  action=classifyunbilled   Commande::classifyUnBilled
 *   borrar       action=confirm_delete     CommandeIntegros::delete
 *
 *   COPIA=mercaboy_prueba_pedidos_php DOCUMENTOS=/tmp/.../documentos-prueba-pedidos-php \
 *     ENTRADA='{"op":"validar","usuario":1,"id":12}' php83 pedidos-acciones-copia.php
 *
 * Imprime un JSON con el resultado. Nunca usar con la base real.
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
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "La carpeta de documentos no es la de prueba\n"); exit(1); }
$conf->global->MAIN_DISABLE_PDF_AUTOUPDATE = 1;

require_once DOL_DOCUMENT_ROOT.'/commande/class/commande.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/class/CommandeIntegros.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/ventas_tabs_cambios.lib.php';

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'orders', 'bills', 'agenda', 'other', 'errors'));

$falla = function ($msg) {
	echo json_encode(array('ok' => false, 'error' => strip_tags((string) $msg))), "\n";
	exit(0);
};
$error = function ($o) {
	return $o->error ?: implode(' ', (array) $o->errors);
};

$o = new Commande($db);
if ($o->fetch((int) $e['id']) <= 0) $falla('No existe');
$o->fetch_thirdparty();
// Hook de la ficha (plugin auditoria_modulos/ventas.php): foto de antes
integrosVentasTabsAuditoria('pedido', $o->id, '', 'ficha', false, true);
$salida = array('ok' => true);
$op = $e['op'];

if ($op === 'validar') {
	// card.php confirm_validate: db->begin, CommandeIntegros::valid, commit
	$db->begin();
	$c = new CommandeIntegros($db);
	$c->fetch($o->id);
	$r = $c->valid($user, 0, 0);
	if ($r < 0) { $db->rollback(); $falla($error($c)); }
	$db->commit();
	if ($r === 0) $falla('Ya validado');
	$salida['ref'] = $c->ref;
} elseif ($op === 'borrador') {
	$c = new CommandeIntegros($db);
	$c->fetch($o->id);
	if ($c->setDraft($user, '') < 0) $falla($error($c));
} elseif ($op === 'cerrar') {
	if ($o->cloture($user) < 0) $falla($error($o));
} elseif ($op === 'anular') {
	if ($o->cancel($user, 0) < 0) $falla($error($o));
} elseif ($op === 'reabrir') {
	if ($o->statut == Commande::STATUS_CANCELED || $o->statut == Commande::STATUS_CLOSED) {
		if ($o->set_reopen($user) <= 0) $falla($error($o));
	} else {
		$falla('Solo se reabre un pedido entregado o anulado');
	}
} elseif ($op === 'facturado') {
	if ($o->classifyBilled($user) < 0) $falla($error($o));
} elseif ($op === 'nofacturado') {
	if ($o->classifyUnBilled($user) < 0) $falla($error($o));
} elseif ($op === 'borrar') {
	$c = new CommandeIntegros($db);
	$c->fetch($o->id);
	if ($c->delete($user) <= 0) $falla($error($c));
} else {
	$falla('Operación desconocida');
}
echo json_encode($salida), "\n";
