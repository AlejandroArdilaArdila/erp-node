<?php
/**
 * Genera los vectores de prueba de la venta POS con el código REAL de apipos:
 * ejecuta FacturacionService::validarFacturaPos con un ServiceGlobalService que
 * captura los parámetros del CALL en vez de ejecutarlo (no toca la base).
 *
 *   php84 libs/domain/src/facturacion/vectores/generar-vectores-venta.php \
 *     /var/www/erp-mercaboy/apipos > libs/domain/src/facturacion/vectores/venta-pos.json
 *
 * Las entradas ya vienen "limpias" (sin textos vacíos ni espacios de sobra),
 * como quedan después de TrimStrings y ConvertEmptyStringsToNull de Laravel.
 */

$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

use App\Services\Facturacion\FacturacionService;
use App\Services\ServiceGlobal\ServiceGlobalService;
use Illuminate\Http\Request;

final class CapturaProcedimiento extends ServiceGlobalService
{
    public array $parametros = [];

    public function __construct() {}

    public function ejecutarProcedimientoUltimoResultado(string $procedimiento, array $parametros): array
    {
        $this->parametros = $parametros;
        return ['reason' => 'OK', 'response_json' => '{"success": true}'];
    }

    public function registrarTextoEnLog(string $etiqueta, string $texto): void {}
}

$lineaCompleta = [
    'idProduct' => '15', 'cant' => '2.5', 'precio' => 1000, 'tva_tx' => '19', 'nivelPrecio' => 1,
    'descuento' => 0, 'discount' => 5, 'accion' => 'guardar', 'lote' => 'L-1', 'fk_plantilla' => '3',
    'observaciones' => 'sin cebolla', 'note' => null, 'description' => '  CEPILLO COLOR ROJO  ',
    'localtax1_tx' => 0, 'localtax1_type' => '0', 'localtax2_tx' => 0, 'localtax2_type' => '0',
    'nivelPrecioSinIva' => 840.34, 'nivelPrecioConIva' => 1000, 'precioTotalSinIva' => 2100.84,
    'valorIva' => 399.16, 'precioTotalConDescuento' => 2375.5, 'costoUnitario' => 500.5,
    'retefuente' => 0, 'variante' => ['atributo' => ' Color ', 'valor' => 'Rojo '],
];
$lineaMinima = ['idProduct' => 20, 'cant' => 1, 'lote' => '', 'precioUnitario' => 100, 'totalConIva' => 119];

$casos = [
    'venta_completa' => [
        'fk_facture' => 0, 'fecha' => '2026-11-29 10:15', 'customerId' => '7', 'employeeId' => 5,
        'notaPrivada' => 'nota', 'nivelPrecioGlobal' => 2, 'cashId' => '3',
        'lines' => [$lineaCompleta, $lineaMinima],
        'metodoPago' => [['idMetodo' => 1, 'valor' => 2000.5], ['idMetodo' => 4, 'valor' => 500]],
        'tipo_fac' => '2', 'refLocal' => 'VTA-LOCAL-001', 'efectivo' => '2500.75', 'regreso' => 0.25,
        'fk_caja_local' => 'CAJA-LOCAL-001', 'direccionEntrega' => 'Calle 1', 'numeroBolsas' => '2',
        'tipoEntrega' => 1, 'lat' => '4.6097', 'lng' => -74.0817, 'id_coupon' => 0, 'total_field' => '2875',
        'eliminarItems' => 'false', 'cotizacion' => 1, 'autorizacion' => 'yes', 'app' => true,
        'fecha_pos' => '2026-11-29T10:15:00', 'tuvo_error' => false, 'detalle_error' => null,
        'numeracionLocal' => true, 'numFacLocal' => 'MBOY-100', 'consecutivoLocal' => '100',
        'cufeLocal' => 'abc', 'qrLocal' => 'qr', 'resolucionLocal' => 'R1', 'resolucionNumeroLocal' => '187',
        'softwareIdLocal' => 'sw', 'fechaFacturaLocal' => '2026-11-29', 'notaPublica' => 'gracias',
        'desbloquear' => 'on', 'lineasCalculadas' => '1', 'retefuente' => '1000', 'reteica' => 0,
        'notaFacturacion' => 'VISA 1234',
    ],
    'provisional_sin_opcionales' => [
        'fecha' => '2026-11-29 08:00:00', 'customerId' => 7, 'employeeId' => 5, 'cashId' => 3,
        'provisional' => true, 'lines' => [$lineaMinima], 'metodoPago' => 'no es lista',
        'tipo_fac' => 3, 'refLocal' => 'COT-1', 'fk_caja_local' => 'CAJA-LOCAL-001',
        'direccionEntrega' => '0', 'esCotizacion' => 'true',
    ],
];

$capturador = new CapturaProcedimiento();
$servicio = new FacturacionService(
    $capturador,
    $app->make(App\Services\ServiceGlobal\ServiceFuncionesService::class),
    $app->make(App\Services\Facturacion\CotizacionService::class),
);

$vectores = [];
foreach ($casos as $nombre => $cuerpo) {
    $peticion = Request::create('/api/api.php/integrospos/pos/ticket/payment', 'POST', $cuerpo);
    $servicio->validarFacturaPos($peticion, new App\Models\Usuario());
    $vectores[$nombre] = ['entrada' => $cuerpo, 'parametros' => $capturador->parametros];
}
echo json_encode($vectores, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), "\n";
