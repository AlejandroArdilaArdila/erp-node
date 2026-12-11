<?php
/**
 * Banco de pruebas (solo para copias): el PDF del comprobante de egreso (dowloadPdf tipo 1) o del
 * recibo de caja (tipo 2) de integros (Documentos::descargarDocumento) con el código real, pero con
 * un TCPDF que anota cada celda que dibuja. No escribe archivos. Único cambio al código de integros:
 * la consulta del asiento lleva ORDER BY rowid (integros no ordenaba; erp-node lo corrige).
 *
 *   COPIA=mercaboy_prueba_cepdf DOCUMENTOS=/tmp/.../documentos-prueba-cepdf TIPO=1 \
 *     ENTRADA='{"id":5,"tipoDoc":"LETTER","cantidadPaginas":1,"tipoReferencia":"externa"}' \
 *     php83 -d date.timezone=America/Bogota comprobante-pdf.php
 *
 * Imprime un JSON con las celdas. Nunca usar con la base real.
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

require_once DOL_DOCUMENT_ROOT.'/includes/tecnickcom/tcpdf/tcpdf.php';

/** TCPDF que anota lo que dibuja. */
class TCPDFGrabador extends TCPDF
{
	public static $celdas = array();
	/** Dentro de un MultiCell o HTML, las celdas que TCPDF escribe son sus líneas. */
	private $dentro = 0;
	private $lineas = array();
	private function anotar($tipo, $x, $y, $w, $h, $txt, $extra = array())
	{
		self::$celdas[] = array_merge(array(
			'tipo' => $tipo,
			'pagina' => $this->getPage(),
			'x' => round((float) $x, 3),
			'y' => round((float) $y, 3),
			'w' => round((float) $w, 3),
			'h' => round((float) $h, 3),
			'texto' => (string) $txt,
			'fuente' => $this->FontFamily.$this->FontStyle.' '.$this->FontSizePt,
		), $extra);
	}
	public function Cell($w, $h = 0, $txt = '', $border = 0, $ln = 0, $align = '', $fill = false, $link = '', $stretch = 0, $ignore_min_height = false, $calign = 'T', $valign = 'M')
	{
		if ($this->dentro > 0) {
			$this->lineas[] = (string) $txt;
			return parent::Cell($w, $h, $txt, $border, $ln, $align, $fill, $link, $stretch, $ignore_min_height, $calign, $valign);
		}
		$pagina = $this->getPage();
		$x = $this->GetX();
		$y = $this->GetY();
		parent::Cell($w, $h, $txt, $border, $ln, $align, $fill, $link, $stretch, $ignore_min_height, $calign, $valign);
		// Si hubo salto automático, la celda quedó arriba de la página nueva.
		if ($this->getPage() !== $pagina && $ln == 0) $y = $this->tMargin;
		$this->anotar('Cell', $x, $y, $w == 0 ? $this->w - $this->rMargin - $x : $w, max($h, $this->getCellHeight($this->FontSize)), $txt, array('borde' => (string) $border, 'alinea' => (string) $align, 'relleno' => (bool) $fill, 'ln' => (int) $ln, 'yDespues' => round($this->GetY(), 3)));
	}
	public function MultiCell($w, $h, $txt, $border = 0, $align = 'J', $fill = false, $ln = 1, $x = null, $y = null, $reseth = true, $stretch = 0, $ishtml = false, $autopadding = true, $maxh = 0, $valign = 'T', $fitcell = false)
	{
		$x0 = $x === null || $x === '' ? $this->GetX() : $x;
		$y0 = $y === null || $y === '' ? $this->GetY() : $y;
		if ($this->dentro === 0) $this->lineas = array();
		$this->dentro++;
		$r = parent::MultiCell($w, $h, $txt, $border, $align, $fill, $ln, $x, $y, $reseth, $stretch, $ishtml, $autopadding, $maxh, $valign, $fitcell);
		$this->dentro--;
		if (!$ishtml) {
			$this->anotar('MultiCell', $x0, $y0, $w, $h, $txt, array('borde' => (string) $border, 'alinea' => (string) $align, 'yDespues' => round($this->GetY(), 3), 'lineas' => $this->lineas));
		}
		return $r;
	}
	public function writeHTMLCell($w, $h, $x, $y, $html = '', $border = 0, $ln = 0, $fill = false, $reseth = true, $align = '', $autopadding = true)
	{
		$x0 = $x === '' ? $this->GetX() : $x;
		$y0 = $y === '' ? $this->GetY() : $y;
		$pagina = $this->getPage();
		$this->lineas = array();
		$this->dentro++;
		$r = parent::writeHTMLCell($w, $h, $x, $y, $html, $border, $ln, $fill, $reseth, $align, $autopadding);
		$this->dentro--;
		$this->anotar('HTML', $x0, $y0, $w, 0, $html, array('paginaInicio' => $pagina, 'yDespues' => round($this->GetY(), 3), 'lineas' => $this->lineas));
		return $r;
	}
	public function Image($file, $x = null, $y = null, $w = 0, $h = 0, $type = '', $link = '', $align = '', $resize = false, $dpi = 300, $palign = '', $ismask = false, $imgmask = false, $border = 0, $fitbox = false, $hidden = false, $fitonpage = false, $alt = false, $altimgs = array())
	{
		$this->anotar('Image', $x, $y, $w, $h, basename((string) $file));
		return parent::Image($file, $x, $y, $w, $h, $type, $link, $align, $resize, $dpi, $palign, $ismask, $imgmask, $border, $fitbox, $hidden, $fitonpage, $alt, $altimgs);
	}
	public function Output($name = 'doc.pdf', $dest = 'I')
	{
		self::$celdas[] = array('tipo' => 'Fin', 'paginas' => $this->getNumPages());
		return '';
	}
}

// El servicio real de integros, con el TCPDF que anota (solo cambia esa línea).
$fuente = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integros/services/documentos.services.php');
$cambiado = str_replace('new \\TCPDF(', 'new \\TCPDFGrabador(', $fuente, $n);
if ($n !== 1) { fwrite(STDERR, "No se encontró new \\TCPDF( en Documentos\n"); exit(1); }
// Los asientos de egreso y recibo sin ORDER BY salen en el orden de un índice de MySQL: se ordenan
// por rowid, que es lo que hace erp-node (corrección), para comparar lo demás.
$cambiado = str_replace('WHERE iab.doc_ref =\'" . $db->escape($ref) . "\'";', 'WHERE iab.doc_ref =\'" . $db->escape($ref) . "\' ORDER BY iab.rowid";', $cambiado, $n2);
if ($n2 !== 2) { fwrite(STDERR, "No se encontraron las consultas del asiento en Documentos ($n2)\n"); exit(1); }
$archivo = rtrim($documentos, '/').'/documentos-grabador.php';
file_put_contents($archivo, $cambiado);
require_once $archivo;

$servicio = new Documentos($db);
$datos = array(
	'idrecibo' => (int) $e['id'],
	'tipoDoc' => $e['tipoDoc'] ?? 'LETTER',
	'cantidadPaginas' => (int) ($e['cantidadPaginas'] ?? 1),
);
foreach (array('mostrarDetalle', 'mostrarCuenta', 'tipoReferencia') as $k) {
	if (isset($e[$k])) $datos[$k] = $e[$k];
}
ob_start();
$tipo = (int) getenv('TIPO');
if ($tipo !== 1 && $tipo !== 2) { fwrite(STDERR, "TIPO debe ser 1 o 2\n"); exit(1); }
$servicio->descargarDocumento($datos, $tipo, false);
ob_end_clean();
echo json_encode(array('ok' => true, 'celdas' => TCPDFGrabador::$celdas), JSON_UNESCAPED_UNICODE), "\n";
