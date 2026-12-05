<?php
/**
 * Respuesta REAL de apipos para las rutas de productos del POS, para compararla
 * con erp-node (comparar-productos-erp.mts) sobre los mismos datos:
 *
 *   php84 sql/diagnostico/comparar-productos-apipos.php /var/www/erp-mercaboy/apipos buscar '{"byRefODesc":"kiwi"}'
 *
 * Métodos: buscar (searchProducto), promo ({idPromo, ...}), especiales ({idPromo}), validar,
 * guardar (postCreateProduct: ESCRIBE; solo en una copia y con DOLIBARR_URL apuntando a un
 * puerto cerrado, para que no contabilice en el ERP real).
 * Host de la petición: localhost. Usuario Dolibarr 1.
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'buscar';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

$usuario = App\Models\Usuario::query()->findOrFail(1);
$peticion = Illuminate\Http\Request::create('http://localhost/api/x', 'POST', $entrada);
try {
    $resultado = match ($metodo) {
        'buscar' => $app->make(App\Services\Producto\ProductoService::class)->listarApp($peticion),
        'promo' => $app->make(App\Services\Productos\ProductosService::class)->productosPorPromocion($peticion, (int) ($entrada['idPromo'] ?? 0), $usuario),
        'especiales' => (function () use ($app, $entrada) {
            $p = $app->make(App\Services\Producto\PromocionService::class)->promocionesEspeciales(($entrada['idPromo'] ?? 0) > 0 ? (int) $entrada['idPromo'] : null);
            return ['fechaConsulta' => now()->format('Y-m-d H:i:s'), 'total' => count($p), 'promociones' => $p];
        })(),
        'guardar' => $app->make(App\Services\Productos\ProductosService::class)->guardarProducto($peticion, $usuario),
        'validar' => $app->make(App\Services\Productos\ProductosService::class)->validarProducto($peticion),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
} catch (Throwable $e) {
    $resultado = ['_status' => 500, '_cuerpo' => ['error' => get_class($e) . ': ' . $e->getMessage()]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
