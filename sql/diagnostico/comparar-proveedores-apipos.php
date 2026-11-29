<?php
/**
 * Respuestas REALES de apipos para las rutas del portal de proveedores
 * (login, productos, categorías, preórdenes y PDF), pasando por el kernel HTTP
 * de Laravel sin middleware (no toca los contadores de throttle). Para
 * compararlas con erp-node (comparar-proveedores-erp.sh). ESCRIBE (preórdenes):
 * solo contra una copia.
 *
 *   DB_DATABASE=mercaboy_prueba_prov php84 sql/diagnostico/comparar-proveedores-apipos.php \
 *     /var/www/erp-mercaboy/apipos casos.json
 *
 * casos.json: [{ "metodo": "GET", "ruta": "/api/...", "clave": "KEY", "cuerpo": {...} }, ...]
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$casos = json_decode(file_get_contents($argv[2]), true);
if (!str_contains((string) getenv('DB_DATABASE'), 'prueba')) {
    fwrite(STDERR, "Escribe: solo contra una copia (DB_DATABASE con 'prueba').\n");
    exit(1);
}
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->instance('middleware.disable', true);
$kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
$salida = [];
foreach ($casos as $caso) {
    $servidor = ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'];
    if (isset($caso['clave'])) $servidor['HTTP_DOLAPIKEY'] = $caso['clave'];
    $peticion = Illuminate\Http\Request::create(
        $caso['ruta'], $caso['metodo'], [], [], [], $servidor,
        isset($caso['cuerpo']) ? json_encode($caso['cuerpo']) : null,
    );
    $r = $kernel->handle($peticion);
    $tipo = (string) $r->headers->get('Content-Type');
    $contenido = $r->getContent();
    $salida[] = [
        'status' => $r->getStatusCode(),
        'pdf' => str_starts_with($tipo, 'application/pdf'),
        'disposicion' => $r->headers->get('Content-Disposition'),
        'cuerpo' => str_starts_with($tipo, 'application/pdf') ? strlen($contenido) > 500 : json_decode($contenido, true),
    ];
    $kernel->terminate($peticion, $r);
}
echo json_encode($salida, JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION), "\n";
