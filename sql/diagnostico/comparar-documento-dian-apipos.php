<?php
/**
 * apipos: documento DIAN armado (datos del PDF), pdfDian (sin el binario) y
 * enviarFactura, para compararlos con erp-node (comparar-documento-dian-erp.mts).
 * Crea links públicos y registra envíos: solo contra una copia.
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'documento';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
if (!str_contains((string) getenv('DB_DATABASE'), 'prueba')) { fwrite(STDERR, "Solo contra una copia.\n"); exit(1); }
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$pdf = $app->make(App\Services\Facturacion\FacturaPdfDianService::class);
$peticion = Illuminate\Http\Request::create('/api/x', 'POST', $entrada);
try {
    $resultado = match ($metodo) {
        'documento' => (function () use ($pdf, $entrada) {
            $d = $pdf->armarDocumento((int) $entrada['idFactura']);
            $d['validada'] = $pdf->validadaDian($d);
            return $d;
        })(),
        'pdf' => (function () use ($pdf, $peticion) {
            $r = $pdf->generar($peticion);
            $r['pdf'] = substr(base64_decode($r['pdf']), 0, 5);
            return $r;
        })(),
        'enviar' => (function () use ($app, $peticion) {
            [$s, $b] = $app->make(App\Services\Facturacion\FacturaEnvioService::class)->enviar($peticion);
            return ['_status' => $s, '_cuerpo' => $b];
        })(),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
