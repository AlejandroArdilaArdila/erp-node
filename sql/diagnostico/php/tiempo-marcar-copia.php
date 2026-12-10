<?php
/**
 * Banco de pruebas (solo para copias): UNA operación de "Mi jornada" de Control de tiempo con la
 * clase real IntegrosTime (custom/integrostime/class/integrostime.class.php). La llama
 * sql/diagnostico/comparar-tiempo-mi-jornada.mts.
 *
 *   COPIA=mercaboy_prueba_jornada_php OPERACION='{"metodo":"marcar","usuario":5,"tipo":1,
 *     "fecha_hora":"2026-02-02 07:45:00"}' php83 -d date.timezone=UTC tiempo-marcar-copia.php
 *
 * Métodos: marcar (registrarMarcacion; sin fecha_hora usa la hora real y completa una fila
 * reservada), excepcion (permitirSiguienteSinRestriccion), siguiente
 * (getSiguienteTipoPermitido), esperada (getHoraEsperadaTipo de cada tipo), horas
 * (calcularHorasDia) y horaActual (la hora con que guarda una marcación sin fecha_hora).
 * Horas extra (comparar-tiempo-horas-extra.mts): horaExtra (registrarHoraExtra),
 * actualizarHoraExtra, horasExtraDia (getHorasExtraDia), salidasTardias
 * (getSalidasTardiasSinJustificar), justificar (justificarSalidaTardia) y programacion
 * (getProgramacionProximosDias).
 * Imprime una línea JSON. Nunca usar con la base real; no envía correos.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$o = json_decode((string) getenv('OPERACION'), true);
if (!is_array($o)) { fwrite(STDERR, "OPERACION debe ser un JSON\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-jornada');
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
// Sin correos: el comparador no prueba el envío.
$conf->global->INTEGROSTIME_HIKVISION_ENVIAR_EMAIL_EXITO = 0;
$conf->global->INTEGROSTIME_HIKVISION_ENVIAR_EMAIL_FALLO = 0;
$conf->global->MAIN_MAIL_EMAIL_FROM = '';
require_once $raiz.'custom/integrostime/class/integrostime.class.php';

$it = new IntegrosTime($db);
$usuario = (int) ($o['usuario'] ?? 0);
$salida = null;
switch ($o['metodo'] ?? '') {
	case 'marcar':
		$r = $it->registrarMarcacion(
			$usuario,
			(int) ($o['tipo'] ?? 0),
			(string) ($o['observaciones'] ?? ''),
			'127.0.0.1',
			'app',
			null,
			null,
			$o['fecha_hora'] ?? null,
			!empty($o['turno']) ? (int) $o['turno'] : null,
			(string) ($o['comentario_turno'] ?? '')
		);
		$salida = $r < 0 ? array('error' => $it->error) : array('ok' => true);
		break;
	case 'excepcion':
		$r = $it->permitirSiguienteSinRestriccion($usuario, (int) ($o['tipo'] ?? 0), (string) ($o['motivo'] ?? ''));
		$salida = $r <= 0 ? array('error' => $it->error) : array('ok' => true);
		break;
	case 'siguiente':
		$salida = array('siguiente' => (int) $it->getSiguienteTipoPermitido($usuario, $o['fecha'] ?? null));
		break;
	case 'esperada':
		$salida = array();
		foreach ($it->listarTiposMarcacion(true) as $t) {
			$salida[(string) $t->rowid] = $it->getHoraEsperadaTipo($usuario, (int) $t->rowid, $o['fecha']);
		}
		break;
	case 'horas':
		$salida = $it->calcularHorasDia($usuario, $o['fecha']);
		break;
	case 'horaActual':
		// Fecha y hora (hasta la hora) con la que el ERP actual guarda una marcación "ahora".
		$salida = array('hora' => substr($db->idate(dol_now()), 0, 13));
		break;
	case 'horaExtra':
		$r = $it->registrarHoraExtra($usuario, $o['fecha'], $o['desde'], $o['hasta'], $o['actividad']);
		$salida = $r < 0 ? array('error' => $it->error) : array('ok' => true);
		break;
	case 'actualizarHoraExtra':
		$r = $it->actualizarHoraExtra((int) $o['id'], $usuario, $o['desde'], $o['hasta'], $o['actividad']);
		$salida = $r < 0 ? array('error' => $it->error) : array('ok' => true);
		break;
	case 'horasExtraDia':
		$salida = array();
		foreach ($it->getHorasExtraDia($usuario, $o['fecha']) as $h) {
			$h = (array) $h;
			$salida[] = array('desde' => substr($h['hora_desde'], 0, 5), 'hasta' => substr($h['hora_hasta'], 0, 5), 'estado' => $h['estado']);
		}
		break;
	case 'salidasTardias':
		$salida = $it->getSalidasTardiasSinJustificar($usuario, 30);
		break;
	case 'justificar':
		$r = $it->justificarSalidaTardia($usuario, $o['fecha'], $o['desde'], $o['hasta'], $o['actividad']);
		$salida = $r < 0 ? array('error' => $it->error) : array('ok' => true);
		break;
	case 'programacion':
		$salida = $it->getProgramacionProximosDias($usuario, 14);
		break;
	default:
		fwrite(STDERR, "Método no permitido\n");
		exit(1);
}
echo "\n", json_encode($salida), "\n";
