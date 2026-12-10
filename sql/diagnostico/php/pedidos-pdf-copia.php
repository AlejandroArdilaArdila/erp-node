<?php
/**
 * Banco de pruebas (solo para copias): contenido del PDF de un pedido con el modelo
 * pdf_orden_venta_simple de integros (core/modules/commande/doc), sin dibujarlo: empresa, caja del
 * número, fechas, cliente, filas (buildLineRow), resumen (prepareResumen) y menciones legales.
 * Lo compara sql/diagnostico/comparar-pedidos-pdf.mts con erp-node.
 *
 *   COPIA=mercaboy_prueba_... DOCUMENTOS=/tmp/.../documentos-prueba-... \
 *     ENTRADA='{"op":"contenido","id":12}' php83 pedidos-pdf-copia.php
 *
 * op=sembrar crea los pedidos de los casos; op=letras devuelve valorEnLetras de unos montos.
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
if (DOL_DATA_ROOT !== $documentos) { fwrite(STDERR, "La carpeta de documentos no es la de prueba\n"); exit(1); }
$conf->global->MAIN_DISABLE_PDF_AUTOUPDATE = 1;

require_once DOL_DOCUMENT_ROOT.'/commande/class/commande.class.php';
require_once DOL_DOCUMENT_ROOT.'/product/class/product.class.php';
require_once DOL_DOCUMENT_ROOT.'/custom/integros/core/modules/commande/doc/pdf_orden_venta_simple.modules.php';

$user = new User($db);
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'orders', 'bills', 'companies', 'products', 'dict'));

$falla = function ($msg) {
	echo json_encode(array('ok' => false, 'error' => strip_tags((string) $msg)), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
};

/** Expone lo que el modelo calcula antes de dibujar. */
class ContenidoOrdenVentaSimple extends pdf_orden_venta_simple
{
	public function contenido($object, $outputlangs)
	{
		$this->esNC = false;
		$this->divisa = '';
		$this->txDivisa = 1;
		$object->fetch_thirdparty();
		$em = $this->emetteur;
		$empresa = array($em->name);
		if ($em->idprof1) $empresa[] = 'NIT '.$em->idprof1;
		if ($em->address) $empresa[] = str_replace(array("\r\n", "\n"), ' ', $em->address);
		if ($em->phone) $empresa[] = 'Tel: '.$em->phone;
		$ciudad = trim($em->town.($em->country ? ' - '.$em->country : ''), ' -');
		if ($ciudad) $empresa[] = $ciudad;
		if ($em->email) $empresa[] = $em->email;

		$fechas = array(
			array('Fecha', dol_print_date($object->date ? $object->date : $object->date_commande, '%d/%m/%Y', false, $outputlangs, true)),
			array('Generación', dol_print_date($object->date_creation ? $object->date_creation : $object->date, '%d/%m/%Y, %H:%M', false, $outputlangs, true)),
		);
		if (!empty($object->delivery_date)) $fechas[] = array('Entrega', dol_print_date($object->delivery_date, '%d/%m/%Y', false, $outputlangs, true));

		$tp = $object->thirdparty;
		$ciudadCli = trim($this->getCiudadLabel($tp->town).($tp->country ? ' - '.$tp->country : ''), ' -');
		$cliente = array(
			array('Señores', (string) $tp->name),
			array('NIT', (string) $tp->idprof1, 'Teléfono', (string) $tp->phone),
			array('Dirección', str_replace(array("\r\n", "\n"), ' ', (string) $tp->address), 'Ciudad', $ciudadCli),
		);

		$filas = array();
		$i = 0;
		foreach ($object->lines as $line) $filas[] = array_map('strval', $this->buildLineRow($line, ++$i, $outputlangs));
		$r = $this->prepareResumen($object, $outputlangs);
		$totales = array();
		foreach ($r['totales'] as $t) $totales[] = array($t[0], $this->fmt($t[1]));
		$legal = getDolGlobalString('LEGAL_MENTIONS');
		$legal = str_replace(array('\\n', "\r\n", "\r"), "\n", $legal);
		return array(
			'titulo' => $this->getTituloDocumento($object, ''),
			'numero' => 'No. '.$this->getNumeroDocumento($object),
			'empresa' => $empresa,
			'fechas' => $fechas,
			'cliente' => $cliente,
			'filas' => $filas,
			'totales' => $totales,
			'letras' => $r['letras'],
			'forma' => $r['forma'],
			'medio' => $r['medio'],
			'observaciones' => $r['obs'],
			'menciones' => $legal ? array_values(array_filter(array_map('trim', explode("\n", $legal)), 'strlen')) : array(),
		);
	}

	public function letras($monto)
	{
		return $this->valorEnLetras($monto);
	}
}

$modelo = new ContenidoOrdenVentaSimple($db);
$op = $e['op'] ?? 'contenido';

if ($op === 'letras') {
	$salida = array();
	foreach ($e['montos'] as $m) $salida[] = $modelo->letras((float) $m);
	echo json_encode(array('ok' => true, 'letras' => $salida), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

if ($op === 'sembrar') {
	$ids = array();
	foreach ($e['casos'] as $caso) {
		$db->begin();
		$c = new Commande($db);
		$c->socid = (int) $caso['cliente'];
		$c->date = strtotime($caso['fecha'].' 12:00:00');
		$c->date_commande = $c->date;
		if (!empty($caso['entrega'])) $c->delivery_date = strtotime($caso['entrega'].' 12:00:00');
		$c->ref_client = $caso['refCliente'] ?? '';
		$c->cond_reglement_id = (int) ($caso['condicion'] ?? 0);
		$c->mode_reglement_id = (int) ($caso['modo'] ?? 0);
		$c->fk_project = (int) ($caso['proyecto'] ?? 0);
		$c->note_public = $caso['nota'] ?? '';
		if ($c->create($user) <= 0) { $db->rollback(); $falla('create: '.$c->error); }
		foreach ($caso['lineas'] as $l) {
			$label = '';
			$desc = $l['descripcion'] ?? '';
			$pu = (float) ($l['precio'] ?? 0);
			$iva = (float) ($l['iva'] ?? 0);
			$idp = (int) ($l['producto'] ?? 0);
			if ($idp) {
				$p = new Product($db);
				$p->fetch($idp);
				if (!isset($l['precio'])) $pu = (float) $p->price;
				if (!isset($l['iva'])) $iva = (float) $p->tva_tx;
				if ($desc === '') $desc = $p->label;
			}
			$label = $l['etiqueta'] ?? '';
			$r = $c->addline($desc, $pu, (float) $l['cantidad'], $iva, 0, 0, $idp, (float) ($l['descuento'] ?? 0), 0, 0, 'HT', 0, '', '', (int) ($l['tipo'] ?? 0), -1, (int) ($l['especial'] ?? 0), 0, null, 0, $label);
			if ($r <= 0) { $db->rollback(); $falla('addline: '.$c->error); }
		}
		if (!empty($caso['validar'])) {
			$c->fetch($c->id);
			if ($c->valid($user, 0) <= 0) { $db->rollback(); $falla('valid: '.$c->error); }
		}
		$db->commit();
		$ids[] = (int) $c->id;
	}
	echo json_encode(array('ok' => true, 'ids' => $ids)), "\n";
	exit(0);
}

try {
	$o = new Commande($db);
	if ($o->fetch((int) $e['id']) <= 0) throw new Exception('No existe el pedido '.$e['id']);
	$o->fetch_lines();
	echo json_encode(array('ok' => true, 'contenido' => $modelo->contenido($o, $langs)), JSON_UNESCAPED_UNICODE)."\n";
} catch (Throwable $t) {
	echo json_encode(array('ok' => false, 'error' => $t->getMessage()))."\n";
}
