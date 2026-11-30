<?php
/**
 * Banco de pruebas (solo copias): arreglo de sustituciones que Dolibarr arma para una factura en
 * el contexto del lote de envío a la DIAN (CLI, sin usuario): pdf_getSubstitutionArray +
 * complete_substitutions_array, y las variables propias de Integros. Imprime JSON.
 *
 *   COPIA=mercaboy_prueba_x ID=10 php83 sustituciones-factura.php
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
require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/integros_pdf.lib.php';
$f = new Facture($db);
$f->fetch((int) getenv('ID'));
$f->fetch_thirdparty();
$f->fetch_optionals();
$langs->loadLangs(array('main', 'bills')); // como integrosObservacionesJsonDian (es_CO en el lote)
$outputlangs = $langs;
$s = pdf_getSubstitutionArray($outputlangs, null, $f);
complete_substitutions_array($s, $outputlangs, $f);
echo json_encode(array('comunes' => $s, 'propias' => integros_pdf_variablesDocumento($f, $outputlangs)), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
