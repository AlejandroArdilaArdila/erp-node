<?php
/**
 * Respuesta REAL de apipos para customers/clients, contra la base que use su .env.
 * Sirve para comparar el contrato con erp-node sobre los mismos datos:
 *
 *   php84 sql/diagnostico/comparar-clientes-apipos.php \
 *     /var/www/erp-mercaboy/apipos '{"orderBy":"nom"}' > apipos.json
 *
 * Usa el usuario Dolibarr 1 (admin). Ojo: igual que el endpoint, ejecuta
 * sp_pos_actualizar_puntos_fidelizacion(0), que vence puntos caducados.
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$entrada = json_decode($argv[2] ?? '{}', true) ?: [];
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

$usuario = App\Models\Usuario::query()->findOrFail(1);
$servicio = $app->make(App\Services\Clientes\ClientesService::class);
$peticion = Illuminate\Http\Request::create('/api/api.php/integrospos/customers/clients', 'POST', $entrada);
echo json_encode($servicio->listarClientes($peticion, $usuario), JSON_UNESCAPED_UNICODE), "\n";
