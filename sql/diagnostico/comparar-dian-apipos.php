<?php
/**
 * Respuesta REAL de apipos para actualizarTransaccion y validarDescripciones del
 * JSON DIAN, para compararla con erp-node (comparar-dian-erp.mts). ESCRIBE:
 * solo contra una copia (DB_DATABASE con 'prueba').
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'actualizar';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
if (!str_contains((string) getenv('DB_DATABASE'), 'prueba')) {
    fwrite(STDERR, "Solo contra una copia.\n");
    exit(1);
}
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$s = $app->make(App\Services\Facturacion\FacturacionService::class);
try {
    $resultado = match ($metodo) {
        'actualizar' => $s->actualizarTransaccionDian(Illuminate\Http\Request::create('/api/x', 'GET', $entrada)),
        'validar' => $s->validarDescripcionesJsonDian((int) ($entrada['idFactura'] ?? 0)),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
} catch (Throwable $e) {
    $resultado = ['_status' => 500, '_cuerpo' => ['error' => get_class($e)]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
