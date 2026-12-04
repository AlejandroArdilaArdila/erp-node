<?php
/**
 * Banco de pruebas (solo para copias): contenido del PDF de una orden de compra con el modelo
 * pdf_orden_compra_simple de integros (core/modules/supplier_order/doc), sin dibujarlo: empresa,
 * caja Para/Nit/Fecha, moneda, filas de la tabla (buildLineRow), totales y observaciones
 * (prepareResumen). Lo compara sql/diagnostico/comparar-orden-compra-pdf.mts con erp-node.
 *
 *   COPIA=mercaboy_prueba_ocpdf DOCUMENTOS=/tmp/.../documentos-prueba-ocpdf \
 *     ENTRADA='{"id":12}' php83 orden-compra-pdf-copia.php
 *
 * Imprime un JSON. Nunca usar con la base real.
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

require_once DOL_DOCUMENT_ROOT.'/fourn/class/fournisseur.commande.class.php';
require_once DOL_DOCUMENT_ROOT.'/core/modules/supplier_order/doc/pdf_orden_compra_simple.modules.php';

$user = new User($db);
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'orders', 'bills', 'companies', 'products', 'dict'));

/** Expone lo que el modelo calcula antes de dibujar. */
class ContenidoOrdenSimple extends pdf_orden_compra_simple
{
	public function contenido($object, $outputlangs)
	{
		global $conf;
		$object->fetch_thirdparty();
		$this->usaMultimoneda = false;
		$em = $this->emetteur;
		$empresa = array($em->name);
		if ($em->idprof1) $empresa[] = 'Nit '.$em->idprof1;
		$empresa[] = '';
		if ($em->address) $empresa[] = str_replace(array("\r\n", "\n"), ' ', $em->address);
		if ($em->phone) $empresa[] = 'Tel: '.$em->phone;
		$ciudad = trim($em->town.($em->country ? ' - '.$em->country : ''), ' -');
		if ($ciudad) $empresa[] = $ciudad;

		$tp = $object->thirdparty;
		$caja = array(
			array('Para', (string) $tp->name),
			array('Nit', (string) $tp->idprof1),
			array('Fecha', dol_print_date($object->date_commande ? $object->date_commande : $object->date, '%Y-%m-%d', false, $outputlangs, true)),
		);
		if (!empty($object->delivery_date)) {
			$caja[] = array('Fecha entrega', dol_print_date($object->delivery_date, '%Y-%m-%d', false, $outputlangs, true));
		}
		if (!empty($object->ref_supplier)) $caja[] = array('Ref. proveedor', (string) $object->ref_supplier);

		$codigo = $object->multicurrency_code ? $object->multicurrency_code : $conf->currency;
		$nombres = array('COP' => 'Peso colombiano', 'USD' => 'Dólar estadounidense', 'EUR' => 'Euro');
		$moneda = ($nombres[$codigo] ?? $codigo).' ('.$codigo.')';

		$filas = array();
		$i = 0;
		foreach ($object->lines as $line) {
			$filas[] = array_map('strval', $this->buildLineRow($line, ++$i, $outputlangs));
		}
		$r = $this->prepareResumen($object, $outputlangs);
		$totales = array();
		foreach ($r['totales'] as $t) $totales[] = array($t[0], $this->fmt($t[1]));
		return array(
			'empresa' => $empresa,
			'caja' => $caja,
			'moneda' => $moneda,
			'filas' => $filas,
			'totales' => $totales,
			'observaciones' => $r['obs'],
		);
	}
}

try {
	$o = new CommandeFournisseur($db);
	if ($o->fetch((int) $e['id']) <= 0) throw new Exception('No existe la orden '.$e['id']);
	$modelo = new ContenidoOrdenSimple($db);
	echo json_encode(array('ok' => true, 'contenido' => $modelo->contenido($o, $langs)), JSON_UNESCAPED_UNICODE)."\n";
} catch (Throwable $t) {
	echo json_encode(array('ok' => false, 'error' => $t->getMessage()))."\n";
}
