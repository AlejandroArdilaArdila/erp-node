<?php
/**
 * Respuesta REAL de apipos para el detalle y el listado de facturas del POS,
 * para compararla con erp-node (comparar-facturas-erp.mts) sobre los mismos datos:
 *
 *   php84 sql/diagnostico/comparar-facturas-apipos.php /var/www/erp-mercaboy/apipos datos '{"id":3643}'
 *
 * Métodos: datos ({id}), detalle (entrada de detalleFactura), listar (entrada de listarApp),
 * cancelar (entrada de cancelarfactura: CREA una nota crédito, solo en una copia).
 * El detalle llama a sp_pos_actualizar_puntos_fidelizacion (vence puntos), como apipos.
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'datos';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

$usuario = App\Models\Usuario::query()->findOrFail(1);
$peticion = Illuminate\Http\Request::create('/api/x', 'POST', $entrada);
try {
    $resultado = match ($metodo) {
        'datos' => $app->make(App\Services\ServiceGlobal\ServiceFuncionesService::class)->datosFactura((int) $entrada['id']),
        'detalle' => $app->make(App\Services\Facturacion\FacturacionService::class)->detalleFactura($peticion, $usuario),
        'listar' => $app->make(App\Services\Facturacion\FacturacionService::class)->listarApp($peticion),
        'cancelar' => $app->make(App\Services\Facturacion\NotaCreditoService::class)->crear($peticion, $usuario),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
} catch (Illuminate\Http\Exceptions\HttpResponseException $e) {
    $r = $e->getResponse();
    $resultado = ['_status' => $r->getStatusCode(), '_cuerpo' => json_decode($r->getContent(), true)];
} catch (Throwable $e) {
    $resultado = ['_status' => 500, '_cuerpo' => ['error' => get_class($e) . ': ' . $e->getMessage()]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
