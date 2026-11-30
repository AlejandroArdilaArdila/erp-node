<?php
/**
 * Genera libs/domain/src/facturacion/sustituciones-dolibarr.datos.ts: lo que el lote de envío
 * a la DIAN (CLI, idioma MAIN_LANG_DEFAULT) usa para sustituir variables en las observaciones y
 * que erp-node no puede leer de la base:
 *  - el orden de las claves de pdf_getSubstitutionArray() + complete_substitutions_array() para
 *    una factura (make_substitutions reemplaza en ese orden; los __EXTRAFIELD_*__ van juntos en
 *    el lugar marcado "__EXTRAFIELD__");
 *  - las traducciones que usan (medios y condiciones de pago, envío, origen, meses, separadores,
 *    formato de fecha) y los símbolos de moneda.
 * Volver a generarlo al actualizar Dolibarr (el test de la instantánea compara las claves).
 *
 *   COPIA=mercaboy_prueba_x ID=10 php83 instantanea-sustituciones.php > libs/domain/src/facturacion/sustituciones-dolibarr.datos.ts
 *   npx prettier --write libs/domain/src/facturacion/sustituciones-dolibarr.datos.ts
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
require_once DOL_DOCUMENT_ROOT.'/compta/facture/class/facture.class.php';
require_once DOL_DOCUMENT_ROOT.'/core/lib/pdf.lib.php';

// Mismo orden de carga que integrosObservacionesJsonDian + integros_pdf_variablesDocumento
$langs->loadLangs(array('main', 'bills'));
$langs->loadLangs(array('bills', 'propal', 'sendings', 'dict'));

$f = new Facture($db);
$f->fetch((int) getenv('ID'));
$f->fetch_thirdparty();
$f->fetch_optionals();
$s = pdf_getSubstitutionArray($langs, null, $f);
complete_substitutions_array($s, $langs, $f);
$claves = array();
foreach (array_keys($s) as $k) {
	if (strpos($k, '__EXTRAFIELD_') === 0) {
		if (!in_array('__EXTRAFIELD__', $claves, true)) $claves[] = '__EXTRAFIELD__';
		continue;
	}
	$claves[] = $k;
}

$traducciones = array();
$prefijos = '/^(PaymentType|PaymentCondition|AvailabilityType|DemandReasonType|SendingMethod|Month\d\d$|MonthShort\d\d$|Day\d$|SeparatorDecimal$|SeparatorThousand$|FormatDateShort$)/';
foreach (array_keys($langs->tab_translate) as $k) {
	if (preg_match($prefijos, $k)) $traducciones[$k] = $langs->transnoentities($k);
}
ksort($traducciones);

$simbolos = array();
$res = $db->query("SELECT code_iso FROM ".MAIN_DB_PREFIX."c_currencies WHERE active = 1 ORDER BY code_iso");
while ($res && ($o = $db->fetch_object($res))) $simbolos[$o->code_iso] = $langs->getCurrencySymbol($o->code_iso);

echo "/**\n * GENERADO por sql/diagnostico/php/instantanea-sustituciones.php (no editar a mano): entorno del\n * lote de envío a la DIAN de Dolibarr para sustituir variables (orden de claves, traducciones,\n * símbolos de moneda).\n */\n";
echo 'export const SUSTITUCIONES_DOLIBARR = ', json_encode(array(
	'generado' => 'sql/diagnostico/php/instantanea-sustituciones.php',
	'dolibarr' => DOL_VERSION,
	'idioma' => $langs->defaultlang,
	'claves' => $claves,
	'traducciones' => $traducciones,
	'simbolos' => $simbolos,
), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT), " as const;\n";
