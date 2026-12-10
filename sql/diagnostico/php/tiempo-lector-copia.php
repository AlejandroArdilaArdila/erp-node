<?php
/**
 * Banco de pruebas (solo para copias): UNA acción de la pantalla del lector biométrico
 * (custom/integrostime/dispositivo_list_ajax.php) con la clase real IntegrosTimeDispositivo. La
 * llama sql/diagnostico/comparar-tiempo-lector.mts.
 *
 *   COPIA=mercaboy_prueba_lector_php DATOS=/tmp/x OPERACION='{"accion":"guardar_mapeo",
 *     "fk_user":5,"employee_no":""}' php83 -d date.timezone=America/Bogota tiempo-lector-copia.php
 *
 * Acciones: empleados, comandos, guardar_mapeo, eliminar_mapeo y crear_comando (sync_usuario,
 * enroll_huella), con la misma lógica del AJAX. DATOS es la carpeta de documentos (fotos).
 * Imprime una línea JSON. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }
$datos = getenv('DATOS');
if (!$datos || strpos($datos, 'lector') === false) { fwrite(STDERR, "DATOS debe ser una carpeta de prueba\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', $datos);
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
require_once $raiz.'custom/integrostime/class/integrostimedispositivo.class.php';

$d = new IntegrosTimeDispositivo($db);
$actor = (int) ($o['actor'] ?? 1);
$fk_user = (int) ($o['fk_user'] ?? 0);
$salida = null;
switch ($o['accion'] ?? '') {
	case 'empleados':
		$salida = array();
		foreach ($d->listarEmpleadosDispositivo() as $e) {
			$e->tiene_foto = file_exists(IntegrosTimeDispositivo::fotoPath($e->fk_user));
			$salida[] = $e;
		}
		break;
	case 'comandos':
		$salida = $d->listarComandos(array('limit' => (int) ($o['limit'] ?? 30)));
		break;
	case 'guardar_mapeo':
		$employeeNo = (string) ($o['employee_no'] ?? '');
		$pin = (string) ($o['pin'] ?? '');
		$esAdmin = !empty($o['es_admin']) ? 1 : 0;
		if ($fk_user <= 0) { $salida = array('ok' => false, 'error' => 'Empleado inválido'); break; }
		if ($pin !== '' && !preg_match('/^\d{4,8}$/', $pin)) { $salida = array('ok' => false, 'error' => 'El PIN debe tener entre 4 y 8 dígitos numéricos'); break; }
		if ($employeeNo === '') {
			$employeeNo = (string) $d->getSiguienteEmployeeNo();
		} else {
			$existente = $d->getMapeoPorEmployeeNo($employeeNo);
			if ($existente && (int) $existente->fk_user !== $fk_user) { $salida = array('ok' => false, 'error' => "El número '$employeeNo' ya está asignado a otro empleado."); break; }
		}
		$res = $d->guardarMapeo($fk_user, $employeeNo, $actor, $pin, $esAdmin);
		$salida = $res > 0 ? array('ok' => true, 'employee_no' => $employeeNo) : array('ok' => false, 'error' => $d->error);
		break;
	case 'eliminar_mapeo':
		$salida = $d->iniciarDesvinculacion($fk_user, $actor);
		break;
	case 'crear_comando':
		$tipo = (string) ($o['tipo'] ?? '');
		$mapeo = $d->getMapeoPorUsuario($fk_user);
		if (!$mapeo && $tipo !== IntegrosTimeDispositivo::TIPO_SYNC_USUARIO) { $salida = array('ok' => false, 'error' => 'Este empleado no tiene employeeNo asignado todavía.'); break; }
		$parametros = array();
		if ($tipo === IntegrosTimeDispositivo::TIPO_SYNC_USUARIO) {
			$resU = $db->query("SELECT firstname, lastname FROM ".MAIN_DB_PREFIX."user WHERE rowid=".$fk_user);
			$u = $resU ? $db->fetch_object($resU) : null;
			$parametros['nombre'] = $u ? trim($u->firstname.' '.$u->lastname) : '';
			$parametros['pin'] = $mapeo ? $mapeo->pin : '';
			$parametros['es_admin'] = $mapeo ? (bool) $mapeo->es_admin : false;
			$foto = IntegrosTimeDispositivo::fotoPath($fk_user);
			if (file_exists($foto)) $parametros['imagen_base64'] = base64_encode(file_get_contents($foto));
		} elseif ($tipo === IntegrosTimeDispositivo::TIPO_ENROLL_HUELLA) {
			$parametros['fingerPrintID'] = (int) ($o['fingerPrintID'] ?? 0) ?: 1;
			$parametros['collectTimeout'] = (int) ($o['collectTimeout'] ?? 0) ?: 30;
		}
		$rowid = $d->crearComando($tipo, $fk_user, $mapeo ? $mapeo->employee_no : null, $parametros, $actor);
		$salida = $rowid > 0 ? array('ok' => true, 'rowid' => (int) $rowid) : array('ok' => false, 'error' => $d->error);
		break;
	default:
		fwrite(STDERR, "Acción no permitida\n");
		exit(1);
}
echo "\n", json_encode($salida), "\n";
