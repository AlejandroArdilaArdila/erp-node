<?php
/**
 * Banco de pruebas (solo para copias): los PDF de cierre de caja de CierresApi de integrospos
 * (downloadPdfFilaDB, downloadPdfFilaAgrupadoDB y el informe del rango, downloadPdf) registrando el texto de cada celda del cuerpo,
 * en orden. PDFexport se carga desde una copia con `new static` para que el registro sea una
 * subclase; el encabezado y el pie no se registran. Responde una línea JSON
 * {"textos": [...], "paginas": n}. Lo llama comparar-cierre-pdf.mts.
 *
 *   COPIA=… ENTRADA='{"usuario":1,"accion":"fila","post":{"rowid":14}}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$e = json_decode((string) getenv('ENTRADA'), true);
if (!is_array($e)) { fwrite(STDERR, "ENTRADA no es JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
$documentos = sys_get_temp_dir().'/documentos-prueba-cierre-pdf';
@mkdir($documentos, 0700, true);
define('DOL_DATA_ROOT', $documentos);
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }

require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/AutoLoader.php';
call_user_func(function () {
	$loader = Luracast\Restler\AutoLoader::instance();
	spl_autoload_register($loader);
	return $loader;
});
require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';

// Copias de PDFexport (como PDFexportBase, con new static) y de CierresApi (sin cargar el original).
$tmp = sys_get_temp_dir().'/cierre-pdf-banco-'.getmypid();
@mkdir($tmp, 0700, true);
$clase = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integrospos/class/PDFAperturaCierre.class.php');
$clase = str_replace('class PDFexport extends TCPDF', 'class PDFexportBase extends TCPDF', $clase);
$clase = str_replace('new self(', 'new static(', $clase);
file_put_contents($tmp.'/pdf.php', $clase);
require_once $tmp.'/pdf.php';
$api = file_get_contents(DOL_DOCUMENT_ROOT.'/custom/integrospos/class/api_cierres.class.php');
$api = str_replace("dol_include_once('/integrospos/class/PDFAperturaCierre.class.php');", '', $api);
file_put_contents($tmp.'/api.php', $api);

class PDFexport extends PDFexportBase
{
	public $registro = array();
	public $posiciones = array();
	private $silencio = 0;
	/** Texto y su hoja y posición (si la celda no cabe, TCPDF la pasa a la hoja siguiente). */
	private function anotar($txt, $h)
	{
		if ($this->silencio || (string) $txt === '') return;
		$this->registro[] = (string) $txt;
		$y = $this->GetY();
		$pag = $this->getPage();
		if ($h > 0 && $y + $h > $this->getPageHeight() - $this->getBreakMargin() && $this->AcceptPageBreak()) { $pag++; $y = $this->tMargin; }
		$this->posiciones[] = array($pag, round($y, 1));
	}
	public function Header() { $this->silencio++; parent::Header(); $this->silencio--; }
	public function Footer() { $this->silencio++; parent::Footer(); $this->silencio--; }
	public function Cell($w, $h = 0, $txt = '', $border = 0, $ln = 0, $align = '', $fill = false, $link = '', $stretch = 0, $ignore_min_height = false, $calign = 'T', $valign = 'M')
	{
		$this->anotar($txt, $h);
		return parent::Cell($w, $h, $txt, $border, $ln, $align, $fill, $link, $stretch, $ignore_min_height, $calign, $valign);
	}
	public function MultiCell($w, $h, $txt, $border = 0, $align = 'J', $fill = false, $ln = 1, $x = null, $y = null, $reseth = true, $stretch = 0, $ishtml = false, $autopadding = true, $maxh = 0, $valign = 'T', $fitcell = false)
	{
		$this->anotar($txt, 0);
		$this->silencio++;
		$r = parent::MultiCell($w, $h, $txt, $border, $align, $fill, $ln, $x, $y, $reseth, $stretch, $ishtml, $autopadding, $maxh, $valign, $fitcell);
		$this->silencio--;
		return $r;
	}
	public function Output($name = 'doc.pdf', $dest = 'I')
	{
		// Close() borra las propiedades (_destroy): se leen antes.
		$textos = $this->registro;
		$posiciones = $this->posiciones;
		$paginas = $this->getNumPages();
		echo json_encode(array('textos' => $textos, 'posiciones' => $posiciones, 'paginas' => $paginas), JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE), "\n";
		return '';
	}
}
require_once $tmp.'/api.php';
register_shutdown_function(function () use ($tmp) {
	@unlink($tmp.'/pdf.php');
	@unlink($tmp.'/api.php');
	@rmdir($tmp);
});

$user = new User($db);
$user->fetch((int) $e['usuario']);
$user->getrights();
$GLOBALS['user'] = $user;
DolibarrApiAccess::$user = $user;
$_POST = $e['post'] ?? array();

$api = new CierresApi();
if ($e['accion'] === 'fila') $api->downloadPdfFilaDB();
elseif ($e['accion'] === 'rango') $api->downloadPdf();
else $api->downloadPdfFilaAgrupadoDB();
