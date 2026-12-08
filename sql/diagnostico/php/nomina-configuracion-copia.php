<?php
/**
 * Banco de pruebas (solo para copias) de Configuración de nómina. UNA operación por proceso, con el
 * código real de Dolibarr / custom/nomina y la auditoría real de integros (se registra al terminar el
 * proceso, como en una petición). Lo llama comparar-nomina-configuracion.mts.
 *
 *   COPIA=… OPERACION='{"tipo":"api","endpoint":"setBonuses","metodo":"setBonuses","cuerpo":{…}}'
 *   COPIA=… OPERACION='{"tipo":"ajustes","post":{"action":"update","SALARIO_MINIMO":"1"}}'
 *   COPIA=… OPERACION='{"tipo":"dict","accion":"add","post":{…}}'      (admin/dict.php, c_nomina_configuracion)
 *   COPIA=… OPERACION='{"tipo":"etiquetas","claves":["SALARIO_MINIMO"]}'
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-nomconf');
define('NOCSRFCHECK', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$conf->global->INTEGROSPOS_WSS_EXTERNO = 1;
$user->fetch(1);
$user->getrights();
$langs->setDefaultLang('es_CO');
$langs->loadLangs(array('main', 'dict', 'admin', 'nomina@nomina'));
require_once DOL_DOCUMENT_ROOT.'/core/lib/admin.lib.php';

/** php://input falso: el cuerpo JSON de la petición (las APIs de nómina lo leen directo). */
class EntradaFalsa
{
	public static $cuerpo = '';
	private $pos = 0;
	private $real = null;
	public $context;
	public function stream_open($path, $mode, $options, &$opened)
	{
		if (strtolower($path) === 'php://input') { $this->pos = 0; return true; }
		stream_wrapper_restore('php');
		$this->real = fopen($path, $mode);
		stream_wrapper_unregister('php');
		stream_wrapper_register('php', 'EntradaFalsa');
		return (bool) $this->real;
	}
	public function stream_read($n)
	{
		if ($this->real) return fread($this->real, $n);
		$r = (string) substr(self::$cuerpo, $this->pos, $n);
		$this->pos += strlen($r);
		return $r;
	}
	public function stream_write($d) { return $this->real ? fwrite($this->real, $d) : 0; }
	public function stream_eof() { return $this->real ? feof($this->real) : $this->pos >= strlen(self::$cuerpo); }
	public function stream_stat() { return array(); }
	public function stream_close() { if ($this->real) fclose($this->real); }
}

$tipo = (string) ($o['tipo'] ?? '');
$salida = array();

if ($tipo === 'etiquetas') {
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_modulos_tabs_cambios.lib.php';
	foreach ((array) $o['claves'] as $k) $salida[$k] = integrosConfigTabsEtiqueta($k);
	echo json_encode($salida, JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

if ($tipo === 'api') {
	require_once DOL_DOCUMENT_ROOT.'/includes/restler/framework/Luracast/Restler/RestException.php';
	if (!class_exists('RestException', false)) class_alias('Luracast\\Restler\\RestException', 'RestException');
	require_once DOL_DOCUMENT_ROOT.'/api/class/api.class.php';
	require_once DOL_DOCUMENT_ROOT.'/api/class/api_access.class.php';
	require_once DOL_DOCUMENT_ROOT.'/custom/nomina/class/api_configuracion.class.php';
	DolibarrApiAccess::$user = $user;
	$endpoint = (string) $o['endpoint'];
	$metodo = (string) $o['metodo'];
	$permitidos = array('actualizar', 'setBonuses', 'setDeducciones', 'actualizarConfigSSRol', 'actualizarConfigConceptoRol', 'actualizar_seguridad_social');
	if (!in_array($metodo, $permitidos, true)) exit(1);
	$_SERVER['REQUEST_METHOD'] = 'POST';
	$_SERVER['PATH_INFO'] = '/nomina/configuracion/'.$endpoint;
	EntradaFalsa::$cuerpo = json_encode($o['cuerpo'] ?? new stdClass(), JSON_UNESCAPED_UNICODE);
	stream_wrapper_unregister('php');
	stream_wrapper_register('php', 'EntradaFalsa');
	$api = new ConfiguracionApi();
	$r = $api->$metodo();
	stream_wrapper_restore('php');
	echo json_encode(array('r' => $r), JSON_UNESCAPED_UNICODE), "\n";
	exit(0);
}

if ($tipo === 'ajustes') {
	// Acciones de custom/nomina/admin/setup.php (bloque "Actions", copiado tal cual) con la auditoría
	// real de la página (integrosConfigModulosDesdePagina, foto antes; la de después al terminar).
	$_SERVER['REQUEST_METHOD'] = 'POST';
	$_SERVER['PHP_SELF'] = '/custom/nomina/admin/setup.php';
	$_POST = (array) ($o['post'] ?? array());
	$_GET = array();
	require_once DOL_DOCUMENT_ROOT.'/custom/integros/lib/config_modulos_tabs_cambios.lib.php';
	integrosConfigModulosDesdePagina();
	$action = GETPOST('action', 'alpha');
	$arrayofparameters = array(
		'SALARIO_MINIMO'=>array(), 'AUXILIO_TRANSPORTE'=>array(), 'AUXILIO_TRANSPORTE_ANT'=>array(), 'HEREGULAR'=>array(),
		'HENOCTURNA'=>array(), 'HENEXOCTURNA'=>array(), 'HEDFREGULAR'=>array(), 'HEDFNOCTURNA'=>array(), 'HEDFEXREGULAR'=>array(),
		'HEDFEXNOCTURNA'=>array(), 'DIAS_MES'=>array(), 'HORAS_MES'=>array(), 'PORC_FS'=>array(), 'SM_FS'=>array(), 'SM_TRANSPORTE'=>array(),
		'TIPO_NOMINA'=>array(), 'ARL'=>array(), 'CAJACOMPENSACION'=>array(), 'UVT'=>array(), 'exempt_from_payment'=>array(),
		'DEPARTAMENTO'=>array(), 'MUNICIPIO'=>array(), 'CEO'=>array(), 'HORA_NOCTURNA_INICIO'=>array(), 'HORA_NOCTURNA_FIN'=>array(),
		'JORNADA_MAXIMA_DIARIA'=>array(), 'JORNADA_MAXIMA_SEMANAL'=>array(), 'HORAS_EXTRA_MAX_DIARIA'=>array(), 'HORAS_EXTRA_MAX_SEMANAL'=>array(),
		'RETENCION_MODO_QUINCENAL'=>array(), 'RETENCION_QUINCENA_COMPLETA'=>array(), 'NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE'=>array(),
		'NOMINA_TIPO_NOTA_CAUSACION'=>array(),
	);
	$arrayofparametersprov = array('CESANTIAS'=>array(), 'INTERES'=>array(), 'VACACIONES'=>array(), 'PRIMA'=>array());
	$arrayofparametersprovseg = array('SALUD'=>array(), 'SALUD_EMPRESA'=>array(), 'PENSION'=>array(), 'PENSION_EMPRESA'=>array(), 'PORC_ARL'=>array(), 'UVT_RETENCION'=>array());
	$arrayofparametersprovfisc = array('SENA'=>array(), 'ICBF'=>array(), 'CAJA'=>array());
	$arrayofparameterDian = array('dian_softwareId'=>array(), 'dian_Code'=>array(), 'dian_Ambiente'=>array(), 'dian_testid'=>array(), 'dian_cert_path'=>array(), 'dian_cert_pass'=>array('password'=>1));
	if (($action == 'update' || $action == 'updateprov' || $action == 'updateprovseg' || $action == 'updateprovfis' || $action == 'updatenom' || $action == 'updatecert')) {
		$db->begin();
		$array = $arrayofparameters;
		if ($action == 'updateprov') $array = $arrayofparametersprov;
		if ($action == 'updateprovseg') $array = $arrayofparametersprovseg;
		if ($action == 'updateprovfis') $array = $arrayofparametersprovfisc;
		if ($action == 'updatenom') $array = $arrayofparameterDian;
		if ($action == 'updatecert') {
			$template = GETPOST('NOMINA_CERT_TEMPLATE', 'restricthtml');
			dolibarr_set_const($db, 'NOMINA_CERT_TEMPLATE', $template, 'chaine', 0, '', $conf->entity);
			$db->commit();
		} else {
			$ciudadElegida = GETPOST('NOMINA_CIUDAD_EMPRESA', 'alpha');
			if ($action == 'update' && preg_match('/^\d{5}$/', $ciudadElegida)) {
				dolibarr_set_const($db, 'DEPARTAMENTO', substr($ciudadElegida, 0, 2), 'chaine', 0, '', $conf->entity);
				dolibarr_set_const($db, 'MUNICIPIO', substr($ciudadElegida, 2), 'chaine', 0, '', $conf->entity);
			}
			foreach ($array as $key => $val) {
				if (GETPOSTISSET($key)) {
					$sanitize = !empty($val['password']) ? 'nohtml' : 'alpha';
					$result = dolibarr_set_const($db, $key, GETPOST($key, $sanitize), 'chaine', 0, '', $conf->entity);
					if ($result < 0) break;
				}
			}
			$db->commit();
		}
	}
	echo json_encode(array('r' => 'ok')), "\n";
	exit(0);
}

if ($tipo === 'dict') {
	// admin/dict.php para el diccionario "Nomina Año Fiscal" (llx_c_nomina_configuracion): las mismas
	// sentencias que arma dict.php (campos obligatorios, rowid = MAX + 1, null si vacío, alphanohtml).
	$_POST = (array) ($o['post'] ?? array());
	$campos = array('anio_fiscal', 'salario_minimo', 'auxilio_transporte', 'uvt', 'uvt_retencion');
	$accion = (string) $o['accion'];
	$rowid = (int) ($o['rowid'] ?? 0);
	if ($accion === 'add' || $accion === 'modify') {
		foreach ($campos as $c) {
			if (!GETPOSTISSET($c) || GETPOST($c) == '') { echo json_encode(array('r' => 'ErrorFieldRequired '.$c)), "\n"; exit(0); }
		}
		$valores = array();
		foreach ($campos as $c) $valores[] = GETPOST($c) == '' ? 'null' : "'".$db->escape(GETPOST($c, 'alphanohtml'))."'";
		if ($accion === 'add') {
			$res = $db->query("SELECT MAX(rowid) as newid FROM ".MAIN_DB_PREFIX."c_nomina_configuracion");
			$newid = ((int) $db->fetch_object($res)->newid) + 1;
			$sql = "INSERT INTO ".MAIN_DB_PREFIX."c_nomina_configuracion (rowid,".implode(',', $campos).",active) VALUES(".$newid.",".implode(',', $valores).",1)";
		} else {
			$sets = array("rowid='".$rowid."'");
			foreach ($campos as $i => $c) $sets[] = $c."=".$valores[$i];
			$sql = "UPDATE ".MAIN_DB_PREFIX."c_nomina_configuracion SET ".implode(', ', $sets)." WHERE rowid = ".$rowid;
		}
	} elseif ($accion === 'delete') {
		$sql = "DELETE FROM ".MAIN_DB_PREFIX."c_nomina_configuracion WHERE rowid = '".$rowid."'";
	} elseif ($accion === 'activate' || $accion === 'disable') {
		$sql = "UPDATE ".MAIN_DB_PREFIX."c_nomina_configuracion SET active = ".($accion === 'activate' ? 1 : 0)." WHERE rowid = ".$rowid;
	} else {
		exit(1);
	}
	$ok = $db->query($sql);
	echo json_encode(array('r' => $ok ? 'ok' : 'error: '.$db->lasterror())), "\n";
	exit(0);
}
exit(1);
