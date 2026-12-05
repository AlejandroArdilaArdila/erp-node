<?php
/**
 * Respuesta REAL de apipos para los endpoints de cotizaciones (CotizacionService),
 * para compararla con erp-node (comparar-cotizaciones-erp.mts) sobre los mismos datos:
 *
 *   php84 sql/diagnostico/comparar-cotizaciones-apipos.php /var/www/erp-mercaboy/apipos listar '{}'
 *
 * Métodos: listar, detalle, refPorRefLocal, validarEstado, auditoria (solo lectura),
 * bloquear, encabezado, eliminarItem, eliminarFactura (ESCRIBEN). Usuario Dolibarr 1.
 * Un abort() se imprime como {"_status": código, "_cuerpo": …}.
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'listar';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

$usuario = App\Models\Usuario::query()->findOrFail(1);
$servicio = $app->make(App\Services\Facturacion\CotizacionService::class);
$peticion = Illuminate\Http\Request::create('/api/x', 'POST', $entrada);
try {
    $resultado = match ($metodo) {
        'listar' => $servicio->listar($peticion),
        'detalle' => $servicio->detalle($peticion),
        'refPorRefLocal' => $servicio->refPorRefLocal($peticion),
        'validarEstado' => $servicio->validarEstado($peticion),
        'auditoria' => $servicio->auditoria($peticion),
        'bloquear' => $servicio->bloqueoCotizacion($peticion, $usuario),
        'encabezado' => $servicio->actualizarEncabezado($peticion),
        'eliminarItem' => $servicio->eliminarItem($peticion),
        'eliminarFactura' => $servicio->eliminarFactura($peticion, $usuario),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
} catch (Illuminate\Http\Exceptions\HttpResponseException $e) {
    $r = $e->getResponse();
    $resultado = ['_status' => $r->getStatusCode(), '_cuerpo' => json_decode($r->getContent(), true)];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
