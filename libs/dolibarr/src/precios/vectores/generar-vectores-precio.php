<?php
/**
 * Genera vectores de calcul_price_total (Dolibarr 24, core/lib/price.lib.php) para probar
 * calcularTotalesLinea. Sin base de datos: impuestos locales en 0 (Colombia) y la
 * configuración por defecto (MAIN_MAX_DECIMALS_UNIT=5, MAIN_MAX_DECIMALS_TOT=2).
 * Uso: php83 generar-vectores-precio.php /ruta/htdocs > precio-linea.json
 */
$htdocs = $argv[1] ?? '/var/www/erp-mercaboy/erp/htdocs';
define('DOL_DOCUMENT_ROOT', $htdocs);
define('MAIN_DB_PREFIX', 'llx_');
$conf = new stdClass();
$conf->global = new stdClass();
$conf->global->MAIN_MAX_DECIMALS_UNIT = 5;
$conf->global->MAIN_MAX_DECIMALS_TOT = 2;
$conf->entity = 1;
$conf->modules = [];
$langs = null;
$hookmanager = new class { public function executeHooks(...$a) { return 0; } public $resArray = []; };
require_once $htdocs.'/core/lib/functions.lib.php';
require_once $htdocs.'/core/lib/price.lib.php';
$mysoc = new stdClass();
$mysoc->country_id = 70;
$mysoc->localtax1_assuj = 0;
$mysoc->localtax2_assuj = 0;

$casos = [];
$cantidades = ['1', '2.5', '12', '0.333', '7'];
$precios = ['1234.56', '0.12345', '85714.28571', '99999.99', '3333.33333', '250000'];
$descuentos = ['0', '5', '12.5', '33.333', '100'];
$ivas = ['0', '5', '19', '8'];
foreach (['HT', 'TTC'] as $base) {
  foreach ($cantidades as $q) {
    foreach ($precios as $p) {
      foreach ($descuentos as $r) {
        foreach ($ivas as $t) {
          $res = calcul_price_total($q, $p, $r, $t, 0, 0, 0, $base, 0, 0, $mysoc, [0, 0, 0, 0], 100, 1, 0);
          // [cantidad, precio, descuento, iva, base] → [total sin IVA, IVA, total con IVA, precio sin IVA, precio con IVA]
          $casos[] = [[$q, $p, $r, $t, $base], [(string) $res[0], (string) $res[1], (string) $res[2], (string) $res[3], (string) $res[5]]];
        }
      }
    }
  }
}
echo "[\n", implode(",\n", array_map('json_encode', $casos)), "\n]\n";
