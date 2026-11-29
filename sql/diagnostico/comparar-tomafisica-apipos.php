<?php
/**
 * Respuesta REAL de apipos para la toma física (TomaFisicaService), usuario 1,
 * para compararla con erp-node (comparar-tomafisica-erp.mts). ESCRIBE: solo
 * contra una copia (DB_DATABASE=…prueba…).
 *
 *   DB_DATABASE=mercaboy_prueba_tfa php84 sql/diagnostico/comparar-tomafisica-apipos.php \
 *     /var/www/erp-mercaboy/apipos guardar '{"idproducto":8991,"idalmacen":2,"tomafisica":"3,5"}'
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'activa';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
if (!str_contains((string) getenv('DB_DATABASE'), 'prueba')) {
    fwrite(STDERR, "Solo contra una copia (DB_DATABASE con 'prueba').\n");
    exit(1);
}
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$usuario = App\Models\Usuario::query()->findOrFail(1);
$peticion = Illuminate\Http\Request::create('/api/x', 'POST', $entrada);
$s = $app->make(App\Services\TomaFisica\TomaFisicaService::class);
try {
    $resultado = match ($metodo) {
        'guardar' => $s->guardarLinea($peticion, $usuario),
        'activa' => $s->tomaActivaUsuario($usuario),
        'catalogo' => $s->temporalTomaFisica($peticion),
        'inicializar' => $s->inicializarToma($peticion, $usuario),
        'cerrar' => $s->cerrarToma($peticion, $usuario),
        'pdf' => (function () use ($s, $entrada) {
            $r = $s->generarPdfToma((int) ($entrada['idtoma'] ?? 0));
            return isset($r['contenido']) ? ['success' => true, 'filename' => $r['filename']] : $r;
        })(),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
