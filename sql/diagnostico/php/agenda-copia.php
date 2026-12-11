<?php
/**
 * Banco de pruebas (solo para copias): lo que hace comm/action/card.php al crear, modificar, mover
 * (index.php mupdate), marcar avance (updatePercent) o eliminar un evento con ActionComm, con la
 * auditoría de integros de la ficha (agenda_eventos). Lo llama comparar-agenda-edicion.mts.
 *
 *   COPIA=mercaboy_prueba_ag_php PETICION='{"funcion":"crear","datos":{...}}' \
 *     php83 -d date.timezone=America/Bogota agenda-copia.php
 *
 * Imprime un JSON con el resultado. Nunca usar con la base real.
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$p = json_decode((string) getenv('PETICION'), true);
if (!is_array($p)) { fwrite(STDERR, "PETICION debe ser un JSON\n"); exit(1); }
$funcion = (string) ($p['funcion'] ?? '');
if (!in_array($funcion, array('crear', 'editar', 'mover', 'porcentaje', 'eliminar'), true)) { fwrite(STDERR, "Función no permitida\n"); exit(1); }

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
define('DOL_DATA_ROOT', sys_get_temp_dir().'/documentos-prueba-agenda');
define('NOCSRFCHECK', 1);
define('NOLOGIN', 1);
define('NOREQUIREMENU', 1);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
$user->fetch((int) ($p['usuario'] ?? 1));
$user->getrights();
$GLOBALS['user'] = $user;
// La auditoría de integros solo registra los eventos que se tocan desde la ficha de la agenda.
$_SERVER['SCRIPT_NAME'] = '/comm/action/card.php';
$_SERVER['REQUEST_METHOD'] = 'POST';
require_once $raiz.'comm/action/class/actioncomm.class.php';
foreach (array('auditoria_cambios.lib.php', 'auditoria_tabs.lib.php', 'core_documentos_tabs_cambios.lib.php') as $lib) {
	require_once $raiz.'custom/integros/lib/'.$lib;
}

$d = (array) ($p['datos'] ?? array());
/** 'AAAA-MM-DD HH:MM:SS' en la zona del usuario → timestamp (dol_mktime con tzuserrel). */
$ts = function ($v) {
	if ($v === null || $v === '') return '';
	return dol_mktime((int) substr($v, 11, 2), (int) substr($v, 14, 2), (int) substr($v, 17, 2), (int) substr($v, 5, 2), (int) substr($v, 8, 2), (int) substr($v, 0, 4), 'tzuserrel');
};
/** Lo que card.php asigna con los campos del formulario. */
$llenar = function (ActionComm $o) use ($d, $ts) {
	$o->type_code = $d['tipo'];
	$o->type_id = dol_getIdFromCode($GLOBALS['db'], $d['tipo'], 'c_actioncomm');
	$o->label = $d['titulo'];
	$o->fulldayevent = !empty($d['todoElDia']) ? 1 : 0;
	$o->datep = $ts($d['inicio']);
	$o->datef = $ts($d['fin'] ?? null);
	$o->percentage = (int) $d['porcentaje'];
	$o->priority = (int) ($d['prioridad'] ?? 0);
	$o->location = (string) ($d['lugar'] ?? '');
	$o->socid = (int) ($d['idTercero'] ?? 0);
	$o->contact_id = (int) ($d['idContacto'] ?? 0);
	$o->socpeopleassigned = array();
	if (!empty($d['idContacto'])) $o->socpeopleassigned[(int) $d['idContacto']] = array('id' => (int) $d['idContacto']);
	$o->userassigned = array();
	foreach ($d['asignados'] as $i => $u) {
		if ($i === 0) $o->userownerid = (int) $u;
		$o->userassigned[(int) $u] = array('id' => (int) $u, 'transparency' => 0);
	}
	$o->transparency = 0;
	$o->note_private = trim((string) ($d['nota'] ?? ''));
};

ob_start();
$r = 0;
$id = (int) ($d['id'] ?? 0);
if ($funcion === 'crear') {
	$o = new ActionComm($db);
	$llenar($o);
	$db->begin();
	$r = $o->create($user);
	$r > 0 ? $db->commit() : $db->rollback();
	$id = (int) $o->id;
} else {
	$o = new ActionComm($db);
	$o->fetch($id);
	$o->fetch_userassigned();
	integrosAuditoriaTabsIniciar('agenda_eventos', $id, 'ficha');
	if ($funcion === 'editar') {
		$llenar($o);
		$r = $o->update($user);
	} elseif ($funcion === 'mover') {
		// index.php action=mupdate: corre inicio y fin, y update().
		$o->datep = $ts($d['inicio']);
		$o->datef = $ts($d['fin'] ?? null);
		$r = $o->update($user);
	} elseif ($funcion === 'porcentaje') {
		$r = $o->updatePercent($id, (int) $d['porcentaje'], $user->id);
	} else {
		$r = $o->delete($user);
	}
}
integrosAuditoriaTabsCerrar();
$salida = ob_get_clean();
echo json_encode(array('resultado' => (int) $r, 'id' => $id, 'error' => $o->error, 'errores' => $o->errors, 'salida' => $salida))."\n";
