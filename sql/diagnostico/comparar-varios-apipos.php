<?php
/**
 * Respuesta REAL de apipos para productos/clientes y actividadesEconomicasIca,
 * para compararla con erp-node (comparar-varios-erp.mts):
 *
 *   php84 sql/diagnostico/comparar-varios-apipos.php /var/www/erp-mercaboy/apipos clientes '{"idcliente":2}'
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'clientes';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$peticion = Illuminate\Http\Request::create('/api/x', 'GET', $entrada);
try {
    $resultado = match ($metodo) {
        'clientes' => $app->make(App\Services\Producto\ProductoService::class)->clienteProductos($peticion),
        'ica' => $app->make(App\Services\Configuracion\ConfiguracionService::class)->actividadesEconomicasIca(),
    };
} catch (Throwable $e) {
    $resultado = ['_status' => 500, '_cuerpo' => ['error' => get_class($e)]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
