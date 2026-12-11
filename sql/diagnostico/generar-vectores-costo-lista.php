<?php
/**
 * Vectores de costo de listas de materiales generados con el PHP REAL del ERP clásico
 * (Bom::calculateCosts de bom/class/bom.class.php, con sus Product, ProductFournisseur, CUnits,
 * Workstation y BOM), para libs/domain/src/fabricacion/costo-lista.spec.ts. SOLO LECTURA:
 *
 *  - Arranca el ERP clásico por CLI (master.inc.php, que apunta a mercaboy_erp_24) para tener sus
 *    clases, su configuración y sus hooks (se inician los de la ficha de BOM, 'bomcard', como
 *    custom/integros/bom/bom_card.php).
 *  - La conexión real queda en READ ONLY, sin autocommit ni commit, y solo deja pasar SELECT/SHOW:
 *    cualquier otra sentencia corta el script antes de llegar a MySQL.
 *  - Productos, precios de proveedor, unidades (copia de llx_c_units de mercavil031126), puestos de
 *    trabajo y listas de materiales hijas NO salen de la base: una conexión en memoria responde las
 *    consultas a esas tablas con los datos de CATALOGO (abajo). La lista de cada caso se arma a mano
 *    (objeto BOM y sus BOMLine), sin fetch ni create. Nada se guarda en ninguna base.
 *  - La configuración del caso (MAIN_MAX_DECIMALS_UNIT/TOT, módulo de puestos) se aplica solo en
 *    memoria.
 *
 * Regenerar (y pegar la salida en VECTORES de costo-lista.spec.ts, con prettier):
 *
 *   php sql/diagnostico/generar-vectores-costo-lista.php > /tmp/vectores-costo-lista.json
 *
 * Imprime { catalogo, casos: [{ nombre, config, lista, resultado: { codigo, total, unitario,
 * lineas: [{ unitario, total }] } }] }; los montos son los float de PHP (json_encode con
 * serialize_precision -1).
 */
if (PHP_SAPI !== 'cli') exit(1);
ini_set('serialize_precision', '-1');
error_reporting(E_ALL & ~E_DEPRECATED & ~E_NOTICE & ~E_WARNING);

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('NOSESSION', 1);
require_once $raiz . 'master.inc.php';

/** Datos en memoria (los mismos que usa el spec). Montos en texto, como los devuelve MySQL. */
$CATALOGO = [
	// fk_product_type, cost_price (null = NULL), pmp, duration
	'productos' => [
		1 => ['tipo' => 0, 'costo' => '1000.5', 'pmp' => '900', 'duracion' => ''],
		2 => ['tipo' => 0, 'costo' => null, 'pmp' => '1234.56789', 'duracion' => ''],
		3 => ['tipo' => 0, 'costo' => '0', 'pmp' => '500', 'duracion' => ''],
		4 => ['tipo' => 0, 'costo' => null, 'pmp' => '0', 'duracion' => ''],
		5 => ['tipo' => 0, 'costo' => null, 'pmp' => null, 'duracion' => ''],
		6 => ['tipo' => 0, 'costo' => '10.005', 'pmp' => '0', 'duracion' => ''],
		7 => ['tipo' => 0, 'costo' => '0.125', 'pmp' => '0', 'duracion' => ''],
		// Producto fabricado por las sublistas: su costo propio no cuenta en la línea con sublista.
		8 => ['tipo' => 0, 'costo' => '999999', 'pmp' => '1', 'duracion' => ''],
		21 => ['tipo' => 1, 'costo' => '50000', 'pmp' => '0', 'duracion' => '8h'],
		22 => ['tipo' => 1, 'costo' => '20000', 'pmp' => '0', 'duracion' => ''],
		23 => ['tipo' => 1, 'costo' => '30000', 'pmp' => '0', 'duracion' => '30mn'],
		24 => ['tipo' => 1, 'costo' => null, 'pmp' => '0', 'duracion' => '1d'],
		25 => ['tipo' => 1, 'costo' => '100', 'pmp' => '0', 'duracion' => '2w'],
		26 => ['tipo' => 1, 'costo' => '7000', 'pmp' => '0', 'duracion' => '1m'],
		27 => ['tipo' => 1, 'costo' => '3600', 'pmp' => '0', 'duracion' => 'h'],
	],
	// llx_product_fournisseur_price (con el estado del proveedor): unitprice, remise_percent, activo
	'proveedores' => [
		3 => [['unitario' => '800', 'descuento' => '10', 'activo' => 1], ['unitario' => '750', 'descuento' => '0', 'activo' => 1], ['unitario' => '100', 'descuento' => '0', 'activo' => 0]],
		5 => [['unitario' => '333.333', 'descuento' => '0', 'activo' => 1]],
		24 => [['unitario' => '45000', 'descuento' => '5', 'activo' => 1]],
		// Producto que ya no existe pero conserva precios de proveedor.
		778 => [['unitario' => '12.5', 'descuento' => '0', 'activo' => 1]],
	],
	// llx_workstation_workstation: thm_operator_estimated, thm_machine_estimated
	'puestos' => [
		1 => ['operario' => '15000.5', 'maquina' => '4500.25'],
		2 => ['operario' => null, 'maquina' => '8000'],
		3 => ['operario' => null, 'maquina' => null],
	],
	// Listas hijas (fk_bom_child): qty y líneas
	'listas' => [
		10 => ['cantidad' => '2', 'lineas' => [
			['producto' => 1, 'cantidad' => '3', 'eficiencia' => '1'],
			['producto' => 2, 'cantidad' => '1.5', 'eficiencia' => '0.95'],
		]],
		11 => ['cantidad' => '1', 'lineas' => [
			['producto' => 8, 'cantidad' => '4', 'eficiencia' => '0.9', 'sublista' => 10],
			['producto' => 4, 'cantidad' => '2', 'eficiencia' => '1'],
			['producto' => 1, 'cantidad' => '1', 'eficiencia' => '1'],
		]],
	],
];

/** llx_c_units de mercavil031126 (el orden importa: CUnits::fetch sin id toma la primera fila). */
$UNIDADES = [
	[1, 'T', 'WeightUnitton', 'T', 3, 'weight'], [2, 'KG', 'WeightUnitkg', 'kg', 0, 'weight'],
	[3, 'G', 'WeightUnitg', 'g', -3, 'weight'], [28, 'P', 'Piece', 'p', 0, 'qty'],
	[30, 'S', 'second', 's', 1, 'time'], [31, 'MI', 'minute', 'mn', 60, 'time'],
	[32, 'H', 'hour', 'h', 3600, 'time'], [33, 'D', 'day', 'd', 86400, 'time'],
	[34, 'W', 'week', 'w', 604800, 'time'], [35, 'MO', 'month', 'm', 2629800, 'time'],
	[36, 'Y', 'year', 'y', 31557600, 'time'], [37, 'U', 'unidades', 'U', 1, 'weight'],
];

$base = ['decimalesUnitario' => 5, 'decimalesTotal' => 2, 'puestos' => true];
$CASOS = [
	['nombre' => 'precio de costo y PMP', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 1, 'cantidad' => '2', 'eficiencia' => '1'],
		['producto' => 2, 'cantidad' => '3', 'eficiencia' => '1'],
	]]],
	['nombre' => 'merma (eficiencia) con decimales de mercavil', 'config' => ['decimalesUnitario' => 2] + $base, 'lista' => ['cantidad' => '3', 'lineas' => [
		['producto' => 1, 'cantidad' => '2', 'eficiencia' => '0.8'],
		['producto' => 2, 'cantidad' => '1.333', 'eficiencia' => '0.97'],
	]]],
	['nombre' => 'costo 0 o PMP 0: menor precio de proveedor', 'config' => $base, 'lista' => ['cantidad' => '2', 'lineas' => [
		['producto' => 3, 'cantidad' => '5', 'eficiencia' => '1'],
		['producto' => 4, 'cantidad' => '1', 'eficiencia' => '1'],
		['producto' => 5, 'cantidad' => '3', 'eficiencia' => '0.9'],
	]]],
	['nombre' => 'sublista', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 8, 'cantidad' => '3', 'eficiencia' => '1', 'sublista' => 10],
		['producto' => 1, 'cantidad' => '1', 'eficiencia' => '1'],
	]]],
	['nombre' => 'sublista anidada (3 decimales en totales)', 'config' => ['decimalesTotal' => 3] + $base, 'lista' => ['cantidad' => '4', 'lineas' => [
		['producto' => 8, 'cantidad' => '2', 'eficiencia' => '0.85', 'sublista' => 11],
	]]],
	['nombre' => 'servicios con puesto de trabajo', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 21, 'cantidad' => '90', 'eficiencia' => '1', 'unidad' => 31, 'puesto' => 1],
		['producto' => 22, 'cantidad' => '2', 'eficiencia' => '1', 'unidad' => 32, 'puesto' => 2],
		['producto' => 23, 'cantidad' => '1', 'eficiencia' => '1', 'unidad' => 33, 'puesto' => 3],
		['producto' => 1, 'cantidad' => '1', 'eficiencia' => '1'],
	]]],
	['nombre' => 'servicios con puesto y el módulo de puestos apagado', 'config' => ['puestos' => false] + $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 21, 'cantidad' => '90', 'eficiencia' => '1', 'unidad' => 31, 'puesto' => 1],
		['producto' => 22, 'cantidad' => '2', 'eficiencia' => '1', 'unidad' => 32, 'puesto' => 2],
	]]],
	['nombre' => 'servicios por duración', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 21, 'cantidad' => '4', 'eficiencia' => '1', 'unidad' => 32],
		['producto' => 23, 'cantidad' => '45', 'eficiencia' => '0.5', 'unidad' => 31],
		['producto' => 24, 'cantidad' => '2', 'eficiencia' => '1', 'unidad' => 33],
		['producto' => 25, 'cantidad' => '1', 'eficiencia' => '1', 'unidad' => 35],
		['producto' => 26, 'cantidad' => '3', 'eficiencia' => '1', 'unidad' => 34],
		['producto' => 22, 'cantidad' => '3', 'eficiencia' => '1', 'unidad' => 32],
		['producto' => 27, 'cantidad' => '2', 'eficiencia' => '1', 'unidad' => 32],
	]]],
	['nombre' => 'DIFERENCIA servicios con unidad que no es de tiempo', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 21, 'cantidad' => '5', 'eficiencia' => '1', 'unidad' => 37],
		['producto' => 21, 'cantidad' => '5', 'eficiencia' => '1', 'unidad' => 28],
		['producto' => 22, 'cantidad' => '5', 'eficiencia' => '1', 'unidad' => 3, 'puesto' => 1],
	]]],
	['nombre' => 'producto que no existe (como en mercavil)', 'config' => ['decimalesUnitario' => 2] + $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 1, 'cantidad' => '1', 'eficiencia' => '1'],
		['producto' => 777, 'cantidad' => '1', 'eficiencia' => '1'],
		['producto' => 778, 'cantidad' => '1', 'eficiencia' => '1'],
	]]],
	['nombre' => 'redondeo de totales y unitario', 'config' => ['decimalesUnitario' => 2] + $base, 'lista' => ['cantidad' => '3', 'lineas' => [
		['producto' => 6, 'cantidad' => '1', 'eficiencia' => '1'],
		['producto' => 7, 'cantidad' => '0.1', 'eficiencia' => '1'],
	]]],
	['nombre' => 'cantidad producida negativa', 'config' => $base, 'lista' => ['cantidad' => '-2', 'lineas' => [
		['producto' => 1, 'cantidad' => '1', 'eficiencia' => '1'],
	]]],
	['nombre' => 'cantidad producida cero', 'config' => $base, 'lista' => ['cantidad' => '0', 'lineas' => [
		['producto' => 1, 'cantidad' => '1', 'eficiencia' => '1'],
	]]],
	['nombre' => 'sin líneas', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => []]],
	// Diferencias a propósito (casos DIFERENCIA; el spec las comprueba aparte): el PHP pasa a horas
	// con la escala de cualquier unidad (gramos: escala -3, horas negativas), toma la PRIMERA fila de
	// llx_c_units cuando la línea no tiene unidad, y aborta el cálculo si el puesto no existe.
	['nombre' => 'DIFERENCIA servicio sin unidad', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 21, 'cantidad' => '2', 'eficiencia' => '1', 'puesto' => 1],
		['producto' => 21, 'cantidad' => '2', 'eficiencia' => '1'],
	]]],
	['nombre' => 'DIFERENCIA puesto que no existe', 'config' => $base, 'lista' => ['cantidad' => '1', 'lineas' => [
		['producto' => 1, 'cantidad' => '1', 'eficiencia' => '1'],
		['producto' => 21, 'cantidad' => '1', 'eficiencia' => '1', 'unidad' => 32, 'puesto' => 99],
		['producto' => 2, 'cantidad' => '1', 'eficiencia' => '1'],
	]]],
];

/** Resultado en memoria con la interfaz de mysqli_result que usa DoliDBMysqli. */
final class ResultadoMemoria
{
	public int $num_rows;
	private int $i = 0;
	public function __construct(private array $filas) { $this->num_rows = count($filas); }
	public function fetch_object() { return $this->i < $this->num_rows ? (object) $this->filas[$this->i++] : null; }
	public function fetch_array() { return $this->i < $this->num_rows ? $this->filas[$this->i++] : null; }
	public function fetch_row() { return $this->i < $this->num_rows ? array_values($this->filas[$this->i++]) : null; }
	public function free_result() {}
}

/**
 * Conexión de los vectores: las tablas de producto, precios de proveedor, unidades, puestos y
 * listas de materiales se responden en memoria; lo demás va a la base real SOLO si es lectura.
 */
final class DbVectores extends DoliDBMysqli
{
	public static array $catalogo = [];
	public static array $unidades = [];

	public static function desde(DoliDBMysqli $original): self
	{
		$nueva = (new ReflectionClass(self::class))->newInstanceWithoutConstructor();
		foreach (get_object_vars($original) as $k => $v) $nueva->$k = $v;
		return $nueva;
	}

	/** Columnas (alias) de la lista del SELECT, separadas por comas fuera de paréntesis. */
	private static function columnas(string $sql): array
	{
		if (!preg_match('/^\s*SELECT\s+(.*?)\s+FROM\s/is', $sql, $m)) return [];
		$partes = [];
		$nivel = 0;
		$actual = '';
		foreach (str_split($m[1]) as $c) {
			if ($c === '(') $nivel++;
			if ($c === ')') $nivel--;
			if ($c === ',' && $nivel === 0) { $partes[] = $actual; $actual = ''; continue; }
			$actual .= $c;
		}
		$partes[] = $actual;
		$cols = [];
		foreach ($partes as $p) {
			$p = trim($p);
			if (preg_match('/\bas\s+(\w+)$/i', $p, $a)) $cols[] = $a[1];
			elseif (preg_match('/(\w+)$/', $p, $a)) $cols[] = $a[1];
		}
		return $cols;
	}

	private static function fila(string $sql, array $valores): array
	{
		$fila = array_fill_keys(self::columnas($sql), null);
		return array_merge($fila, $valores);
	}

	private function memoria(string $sql): ?ResultadoMemoria
	{
		$c = self::$catalogo;
		$p = MAIN_DB_PREFIX;
		if (preg_match("/FROM {$p}product as p\\b.*WHERE p\\.rowid = (\\d+)/s", $sql, $m)) {
			$id = (int) $m[1];
			$d = $c['productos'][$id] ?? null;
			if (!$d) return new ResultadoMemoria([]);
			return new ResultadoMemoria([self::fila($sql, [
				'rowid' => (string) $id, 'ref' => 'P' . $id, 'label' => 'Producto ' . $id, 'entity' => '1',
				'fk_product_type' => (string) $d['tipo'], 'cost_price' => $d['costo'], 'pmp' => $d['pmp'],
				'duration' => $d['duracion'], 'price_base_type' => 'HT', 'tosell' => '1', 'tobuy' => '1',
			])]);
		}
		if (preg_match("/FROM {$p}societe as s, {$p}product_fournisseur_price as pfp.*pfp\\.fk_product = (\\d+)/s", $sql, $m)) {
			$filas = [];
			foreach ($c['proveedores'][(int) $m[1]] ?? [] as $i => $pr) {
				if (!$pr['activo']) continue; // AND s.status = 1
				$filas[] = [
					'supplier_name' => 'Proveedor', 'fourn_id' => '1', 'product_fourn_price_id' => (string) ($i + 1),
					'ref_fourn' => 'R' . $i, 'price' => $pr['unitario'], 'quantity' => '1', 'unitprice' => $pr['unitario'],
					'tva_tx' => '0', 'charges' => '0', 'remise' => '0', 'remise_percent' => $pr['descuento'],
					'fk_supplier_price_expression' => null, 'delivery_time_days' => null, 'multicurrency_price' => null,
					'multicurrency_unitprice' => null, 'multicurrency_tx' => null, 'fk_multicurrency' => null, 'multicurrency_code' => null,
				];
			}
			return new ResultadoMemoria($filas);
		}
		if (preg_match("/FROM {$p}c_units as t/", $sql)) {
			$filas = [];
			foreach (self::$unidades as [$id, $code, $label, $corto, $escala, $tipo]) {
				if (preg_match('/t\.rowid = (\d+)/', $sql, $m) && (int) $m[1] !== $id) continue;
				$filas[] = self::fila($sql, ['rowid' => (string) $id, 'code' => $code, 'label' => $label, 'short_label' => $corto, 'scale' => (string) $escala, 'unit_type' => $tipo, 'active' => '1']);
			}
			return new ResultadoMemoria($filas);
		}
		if (preg_match("/FROM {$p}workstation_workstation as t WHERE t\\.rowid = (\\d+)/", $sql, $m)) {
			$id = (int) $m[1];
			$d = $c['puestos'][$id] ?? null;
			if (!$d) return new ResultadoMemoria([]);
			return new ResultadoMemoria([self::fila($sql, [
				'rowid' => (string) $id, 'ref' => 'W' . $id, 'label' => 'Puesto ' . $id, 'entity' => '1', 'status' => '1',
				'type' => 'HUMAN', 'thm_operator_estimated' => $d['operario'], 'thm_machine_estimated' => $d['maquina'],
			])]);
		}
		if (preg_match("/FROM {$p}workstation_workstation_/", $sql)) return new ResultadoMemoria([]);
		if (preg_match("/FROM {$p}bom_bom as t WHERE t\\.rowid = (\\d+)/", $sql, $m)) {
			$id = (int) $m[1];
			$d = $c['listas'][$id] ?? null;
			if (!$d) return new ResultadoMemoria([]);
			return new ResultadoMemoria([self::fila($sql, [
				'rowid' => (string) $id, 'ref' => 'BOM' . $id, 'entity' => '1', 'bomtype' => '0', 'qty' => $d['cantidad'],
				'efficiency' => '1', 'status' => '1', 'fk_product' => '8',
			])]);
		}
		if (preg_match("/FROM {$p}bom_bomline as l WHERE l\\.fk_bom = (\\d+)/", $sql, $m)) {
			$id = (int) $m[1];
			$filas = [];
			foreach ($c['listas'][$id]['lineas'] ?? [] as $i => $l) {
				$filas[] = self::fila($sql, [
					'rowid' => (string) ($id * 100 + $i), 'fk_bom' => (string) $id, 'fk_product' => (string) $l['producto'],
					'fk_bom_child' => isset($l['sublista']) ? (string) $l['sublista'] : null, 'qty' => $l['cantidad'],
					'qty_frozen' => '0', 'disable_stock_change' => '0', 'efficiency' => $l['eficiencia'],
					'fk_unit' => isset($l['unidad']) ? (string) $l['unidad'] : null, 'position' => (string) ($i + 1),
					'fk_default_workstation' => isset($l['puesto']) ? (string) $l['puesto'] : null,
				]);
			}
			return new ResultadoMemoria($filas);
		}
		if (preg_match("/{$p}(product|bom_|workstation|c_units)/", $sql) && !preg_match("/{$p}(product_extrafields|bom_bom_extrafields|bom_bomline_extrafields|extrafields)\\b/", $sql)) {
			fwrite(STDERR, 'CONSULTA SIN RESPUESTA EN MEMORIA: ' . substr(preg_replace('/\s+/', ' ', $sql), 0, 200) . "\n");
			exit(4);
		}
		return null;
	}

	public function query($query, $usesavepoint = 0, $type = 'auto', $result_mode = 0)
	{
		$enMemoria = $this->memoria((string) $query);
		if ($enMemoria) {
			$this->_results = $enMemoria;
			return $enMemoria;
		}
		if (!preg_match('/^\s*(?:\(?\s*SELECT\b|SHOW\b)/i', (string) $query)) {
			fwrite(STDERR, 'BLOQUEADA (no es lectura): ' . substr(preg_replace('/\s+/', ' ', (string) $query), 0, 120) . "\n");
			exit(3);
		}
		return parent::query($query, $usesavepoint, $type, $result_mode);
	}

	public function begin($textinlog = '') { return 1; }
	public function commit($log = '') { fwrite(STDERR, "BLOQUEADO: commit\n"); exit(3); }
}

// La conexión real: sin autocommit y con la sesión MySQL en READ ONLY.
$db->db->autocommit(false);
if (!$db->db->query('SET SESSION TRANSACTION READ ONLY')) { fwrite(STDERR, "No se pudo poner la sesión en solo lectura\n"); exit(1); }
$ro = $db->db->query('SELECT @@SESSION.transaction_read_only AS ro')->fetch_object();
if ((int) $ro->ro !== 1) { fwrite(STDERR, "La sesión no quedó en solo lectura\n"); exit(1); }
DbVectores::$catalogo = $CATALOGO;
DbVectores::$unidades = $UNIDADES;
$db = DbVectores::desde($db);

require_once DOL_DOCUMENT_ROOT . '/user/class/user.class.php';
$user = new User($db);
$user->admin = 1;
$user->entity = 1;
// Los hooks de la ficha de BOM (custom/integros los usa para reemplazar la ficha): ninguno define
// calculateCostsBom ni calculateCostsBomAfter, pero así se comprueba con el código real.
$hookmanager->initHooks(array('bomcard', 'globalcard'));

// Las clases de puestos se cargan si el módulo está activo al incluir bom.class.php.
$conf->modules['workstation'] = 'workstation';
require_once DOL_DOCUMENT_ROOT . '/bom/class/bom.class.php';
require_once DOL_DOCUMENT_ROOT . '/workstation/class/workstation.class.php';

$salida = ['catalogo' => $CATALOGO + ['unidades' => $UNIDADES], 'casos' => []];
foreach ($CASOS as $caso) {
	$cfg = $caso['config'];
	$conf->global->MAIN_MAX_DECIMALS_UNIT = $cfg['decimalesUnitario']; // solo en memoria
	$conf->global->MAIN_MAX_DECIMALS_TOT = $cfg['decimalesTotal'];
	if ($cfg['puestos']) {
		$conf->modules['workstation'] = 'workstation';
	} else {
		unset($conf->modules['workstation']);
	}
	$bom = new BOM($db);
	$bom->id = 1;
	$bom->qty = (float) $caso['lista']['cantidad'];
	$bom->lines = [];
	foreach ($caso['lista']['lineas'] as $i => $l) {
		$linea = new BOMLine($db);
		$linea->id = $i + 1;
		$linea->fk_bom = 1;
		$linea->fk_product = $l['producto'];
		$linea->fk_bom_child = $l['sublista'] ?? null;
		$linea->qty = (float) $l['cantidad'];
		$linea->efficiency = (float) $l['eficiencia'];
		$linea->fk_unit = $l['unidad'] ?? null;
		$linea->fk_default_workstation = $l['puesto'] ?? null;
		$bom->lines[] = $linea;
	}
	$codigo = $bom->calculateCosts();
	$salida['casos'][] = $caso + ['resultado' => [
		'codigo' => $codigo,
		'total' => $bom->total_cost,
		'unitario' => $bom->unit_cost,
		'lineas' => array_map(fn ($l) => ['unitario' => $l->unit_cost ?? null, 'total' => $l->total_cost ?? null], $bom->lines),
	]];
}
echo json_encode($salida, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), "\n";
