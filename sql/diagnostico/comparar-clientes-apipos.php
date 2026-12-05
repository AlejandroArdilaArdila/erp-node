<?php
/**
 * Respuesta REAL de apipos para los endpoints de clientes, contra la base de su
 * .env (o la de DB_DATABASE si se define en el entorno). Para comparar el
 * contrato con erp-node (comparar-clientes-erp.mts) sobre los mismos datos:
 *
 *   php84 sql/diagnostico/comparar-clientes-apipos.php /var/www/erp-mercaboy/apipos \
 *     listar '{"orderBy":"nom"}' > apipos.json
 *
 * Métodos: listar (customers/clients), pendientes (pos/client/pendingInvoices),
 * productoPuntos, guardar (createClientPos/updateClientPos), redimir (redimirPuntos).
 * Usa el usuario Dolibarr 1. Ojo: guardar y redimir ESCRIBEN; listar y redimir
 * ejecutan sp_pos_actualizar_puntos_fidelizacion. Un abort() se imprime como
 * {"_status": código, "_cuerpo": …}.
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'listar';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

$usuario = App\Models\Usuario::query()->findOrFail(1);
$servicio = $app->make(App\Services\Clientes\ClientesService::class);
$peticion = Illuminate\Http\Request::create('/api/x', 'POST', $entrada);
try {
    $resultado = match ($metodo) {
        'listar' => $servicio->listarClientes($peticion, $usuario),
        'pendientes' => $servicio->obtenerFacturasPendientes($peticion, $usuario),
        'productoPuntos' => $servicio->buscarProductoPuntos($peticion),
        'guardar' => $servicio->guardarCliente($peticion, $usuario),
        'redimir' => $servicio->redimirPuntos($peticion),
    };
} catch (Symfony\Component\HttpKernel\Exception\HttpException $e) {
    $resultado = ['_status' => $e->getStatusCode(), '_cuerpo' => ['message' => $e->getMessage()]];
}
echo json_encode($resultado, JSON_UNESCAPED_UNICODE), "\n";
