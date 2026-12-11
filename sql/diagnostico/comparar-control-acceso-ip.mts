/**
 * Compara la coincidencia de IPs del control de acceso (ipAutorizada) con
 * IntegraAccessControl::ipInCIDR del ERP clásico (custom/integrosac), en IPv4, IPv6 y rangos.
 * Uso: php84 sql/diagnostico/php/control-acceso-ip.php > /tmp/v.json
 *      npx tsx sql/diagnostico/comparar-control-acceso-ip.mts /tmp/v.json
 */
import { readFileSync } from 'node:fs';
import { ipAutorizada } from '../../libs/domain/src/control-acceso/ip.js';

const casos = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as [
  string,
  string,
  boolean,
][];
let iguales = 0;
for (const [ip, regla, php] of casos) {
  const node = ipAutorizada(ip, [regla]);
  if (node === php) iguales++;
  else console.log('DIFERENCIA', ip, regla, 'php', php, 'node', node);
}
console.log(`${iguales} iguales, ${casos.length - iguales} diferencias`);
