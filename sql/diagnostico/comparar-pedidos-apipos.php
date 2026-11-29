<?php
/**
 * Respuesta REAL de apipos para ordenventa/crear, preorden/crear y
 * pedidos/erp/validar-masivo (usuario 1), para compararla con erp-node
 * (comparar-pedidos-erp.mts). ESCRIBE: solo contra una copia.
 *
 *   DB_DATABASE=mercaboy_prueba_pa php84 sql/diagnostico/comparar-pedidos-apipos.php \
 *     /var/www/erp-mercaboy/apipos orden '{"customerId":2,"employeeId":1,"lines":[...]}'
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'validar';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
if ($metodo !== 'validar' && !str_contains((string) getenv('DB_DATABASE'), 'prueba')) {
    fwrite(STDERR, "Escribe: solo contra una copia (DB_DATABASE con 'prueba').\n");
    exit(1);
}
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$usuario = App\Models\Usuario::query()->findOrFail(1);
$peticion = Illuminate\Http\Request::create('/api/x', 'POST', $entrada);
try {
    $resultado = match ($metodo) {
        'orden' => $app->make(App\Services\OrdenVenta\OrdenVentaService::class)->crear($peticion, $usuario),
        'preorden' => $app->make(App\Services\OrdenVenta\PreordenService::class)->crear($peticion, $usuario),
        'validar' => $app->make(App\Services\Facturacion\FacturacionService::class)->validarPedidosMasivo($peticion),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
} catch (Illuminate\Http\Exceptions\HttpResponseException $e) {
    $r = $e->getResponse();
    $resultado = ['_status' => $r->getStatusCode(), '_cuerpo' => json_decode($r->getContent(), true)];
} catch (Throwable $e) {
    $resultado = ['_status' => 500, '_cuerpo' => ['error' => get_class($e)]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
