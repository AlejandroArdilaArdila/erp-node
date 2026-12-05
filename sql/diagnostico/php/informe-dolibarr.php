<?php
/**
 * Respuesta REAL de un informe de custom/informes (Dolibarr) en SOLO LECTURA, para compararla con
 * erp-node (comparar-informes-ventas.mts). Arranca Dolibarr por CLI con tres protecciones: la
 * conexión solo deja pasar SELECT/SHOW (y tablas TEMPORARY), sin autocommit ni commit, y la sesión
 * MySQL en READ ONLY (salvo TEMPORALES=1). Simula el cuerpo JSON de la petición (php://input) y
 * aplica constantes de configuración SOLO en memoria (no se guardan).
 *
 *   php83 informe-dolibarr.php <clase> <método> '<cuerpo JSON>' '<constantes JSON>'
 *   php83 informe-dolibarr.php ventasproductos listVentasProductos '{"startDate":"2026-11-01","endDate":"2026-11-30"}' '{"INFORMES_VENTAS_PRODUCTOS_COSTO":"pmp"}'
 *
 * <clase> es el archivo custom/informes/class/api_<clase>.class.php. Imprime el JSON de la respuesta.
 */
if (PHP_SAPI !== 'cli') exit(1);
[$_, $archivo, $metodo] = $argv + [null, null, null];
$cuerpo = $argv[3] ?? '{}';
$constantes = json_decode($argv[4] ?? '{}', true) ?: [];
if (!$archivo || !preg_match('/^[A-Za-z]+$/', $archivo) || !$metodo) {
    fwrite(STDERR, "Uso: php83 informe-dolibarr.php <clase> <método> '<cuerpo>' '<constantes>'\n");
    exit(1);
}

/** php://input simulado: el informe lee su cuerpo de ahí. */
final class EntradaSimulada
{
    public static string $cuerpo = '';
    private int $pos = 0;
    private bool $esEntrada = false;
    private $real = null;
    public $context;
    public function stream_open($ruta, $modo, $opciones, &$abierta)
    {
        if (strtolower($ruta) === 'php://input') {
            $this->esEntrada = true;
            return true;
        }
        // Cualquier otro php://… (stdout, memory, temp…) se abre con el manejador real.
        stream_wrapper_restore('php');
        $this->real = fopen($ruta, $modo);
        stream_wrapper_unregister('php');
        stream_wrapper_register('php', self::class);
        return $this->real !== false;
    }
    public function stream_read($n)
    {
        if (!$this->esEntrada) return fread($this->real, $n);
        $r = substr(self::$cuerpo, $this->pos, $n);
        $this->pos += strlen($r);
        return $r;
    }
    public function stream_write($d) { return $this->esEntrada ? 0 : fwrite($this->real, $d); }
    public function stream_eof() { return $this->esEntrada ? $this->pos >= strlen(self::$cuerpo) : feof($this->real); }
    public function stream_stat() { return []; }
    public function stream_close() { if ($this->real) fclose($this->real); }
    public function stream_flush() { return $this->real ? fflush($this->real) : true; }
}

$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
require_once $raiz . 'master.inc.php';
/**
 * Conexión que solo deja pasar lecturas (y tablas TEMPORARY de la sesión, que algunos informes
 * usan para el agregado): cualquier otra sentencia corta el script ANTES de llegar a MySQL.
 */
final class DbSoloLectura extends DoliDBMysqli
{
    private const PERMITIDAS = '/^\s*(?:\(?\s*SELECT\b|SHOW\b|SET\s+SESSION\s+max_heap_table_size\s*=\s*\d+\s*$|CREATE\s+TEMPORARY\s+TABLE\b|DROP\s+TEMPORARY\s+TABLE\b)/i';
    /** WITH … puede terminar en SELECT o en UPDATE/DELETE: solo con la sesión en READ ONLY. */
    private const CTE = '/^\s*WITH\b/i';
    public static bool $soloLectura = true;
    public static bool $sesionReadOnly = false;

    public static function desde(DoliDBMysqli $original): self
    {
        $nueva = (new ReflectionClass(self::class))->newInstanceWithoutConstructor();
        foreach (get_object_vars($original) as $k => $v) $nueva->$k = $v;
        return $nueva;
    }

    public function query($query, $usesavepoint = 0, $type = 'auto', $result_mode = 0)
    {
        $permitida = preg_match(self::PERMITIDAS, (string) $query)
            || (self::$sesionReadOnly && preg_match(self::CTE, (string) $query));
        if (!self::$soloLectura || !$permitida) {
            fwrite(STDERR, 'BLOQUEADA (no es lectura): ' . substr(preg_replace('/\s+/', ' ', (string) $query), 0, 120) . "\n");
            exit(3);
        }
        return parent::query($query, $usesavepoint, $type, $result_mode);
    }

    public function begin($textinlog = '') { return 1; }
    public function commit($log = '') { fwrite(STDERR, "BLOQUEADO: commit\n"); exit(3); }
}

// Sin autocommit y sin commit: aunque algo escribiera, se deshace al cerrar la conexión.
$db->db->autocommit(false);
// SIN_GROUP_BY=1: quita ONLY_FULL_GROUP_BY solo en esta sesión, para ver lo que calcularía un
// informe cuyo SQL MySQL rechaza con el sql_mode del servidor (variable de sesión: no escribe).
if (getenv('SIN_GROUP_BY') === '1') {
    $db->db->query("SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'ONLY_FULL_GROUP_BY', '')");
}
// Por defecto, además, la sesión MySQL en READ ONLY (un INSERT/UPDATE/DELETE falla en el
// servidor). Los informes que arman una tabla TEMPORARY (DDL, que READ ONLY no permite) se corren
// con TEMPORALES=1: quedan la lista de sentencias permitidas y el autocommit apagado.
if (getenv('TEMPORALES') !== '1') {
    if (!$db->db->query('SET SESSION TRANSACTION READ ONLY')) { fwrite(STDERR, "No se pudo poner la sesión en solo lectura\n"); exit(1); }
    $ro = $db->db->query('SELECT @@SESSION.transaction_read_only AS ro')->fetch_object();
    if ((int) $ro->ro !== 1) { fwrite(STDERR, "La sesión no quedó en solo lectura\n"); exit(1); }
    DbSoloLectura::$sesionReadOnly = true;
}
$db = DbSoloLectura::desde($db);

foreach ($constantes as $nombre => $valor) {
    $conf->global->$nombre = $valor; // solo en memoria
}
// Usuario administrador en memoria (para las verificaciones de permisos del informe).
require_once DOL_DOCUMENT_ROOT . '/user/class/user.class.php';
$user = new User($db);
$user->admin = 1;
$user->entity = 1;

require_once DOL_DOCUMENT_ROOT . '/includes/restler/framework/Luracast/Restler/AutoLoader.php';
// Las clases de Restler (RestException…) que lanzan los informes, como en api/index.php.
spl_autoload_register(Luracast\Restler\AutoLoader::instance());
require_once DOL_DOCUMENT_ROOT . '/api/class/api.class.php';
require_once DOL_DOCUMENT_ROOT . '/custom/informes/class/api_' . $archivo . '.class.php';
$clase = null;
foreach (get_declared_classes() as $c) {
    $r = new ReflectionClass($c);
    if ($r->getFileName() === realpath(DOL_DOCUMENT_ROOT . '/custom/informes/class/api_' . $archivo . '.class.php')) $clase = $c;
}
if (!$clase) { fwrite(STDERR, "Clase no encontrada\n"); exit(1); }

EntradaSimulada::$cuerpo = $cuerpo;
stream_wrapper_unregister('php');
stream_wrapper_register('php', EntradaSimulada::class);
$api = (new ReflectionClass($clase))->newInstanceWithoutConstructor();
$api->__construct();
try {
    // Argumentos del método (p. ej. el texto de una búsqueda GET): ARGS='["arroz"]'
    $argumentos = json_decode(getenv('ARGS') ?: '[]', true) ?: [];
    $resultado = $api->$metodo(...$argumentos);
} catch (Throwable $e) {
    stream_wrapper_restore('php');
    fwrite(STDERR, get_class($e) . ': ' . $e->getMessage() . "\n");
    exit(2);
}
stream_wrapper_restore('php');
echo is_string($resultado) ? $resultado : json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
