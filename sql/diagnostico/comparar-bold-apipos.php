<?php
/**
 * apipos (BoldController) para validación, estado y webhook de Bold, sin
 * llamar a Bold: solo con datos inválidos, cobros que no consultan a Bold y
 * firmas. Solo contra una copia, con WSS_URL apuntando a un puerto cerrado.
 */
$apipos = $argv[1] ?? '/var/www/erp-mercaboy/apipos';
$metodo = $argv[2] ?? 'estado';
$entrada = json_decode($argv[3] ?? '{}', true) ?: [];
if (!str_contains((string) getenv('DB_DATABASE'), 'prueba')) { fwrite(STDERR, "Solo contra una copia.\n"); exit(1); }
require $apipos . '/vendor/autoload.php';
$app = require $apipos . '/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$c = $app->make(App\Http\Controllers\Bold\BoldController::class);
$r = match ($metodo) {
    'qr' => $c->crearQr(Illuminate\Http\Request::create('/api/x', 'POST', $entrada)),
    'datafono' => $c->cobrarDatafono(Illuminate\Http\Request::create('/api/x', 'POST', $entrada)),
    'estado' => $c->estado((string) $entrada['referencia']),
    'webhook' => (function () use ($c, $entrada) {
        $req = Illuminate\Http\Request::create('/api/bold/webhook', 'POST', [], [], [], [], (string) $entrada['cuerpo']);
        $req->headers->set('x-bold-signature', (string) ($entrada['firma'] ?? ''));
        return $c->webhook($req);
    })(),
};
echo json_encode(['_status' => $r->getStatusCode(), '_cuerpo' => json_decode($r->getContent(), true)], JSON_UNESCAPED_UNICODE), "\n";
