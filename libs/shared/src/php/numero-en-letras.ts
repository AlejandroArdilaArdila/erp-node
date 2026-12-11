/**
 * `ucfirst((new NumberFormatter('es', NumberFormatter::SPELLOUT))->format($valor))` de PHP (ICU):
 * el valor en letras de los recibos de caja y comprobantes de egreso de integros.
 *
 *   «1250000» → «Un millón doscientos cincuenta mil», «21000» → «Veintiún mil»,
 *   «1250000.5» → «Un millón doscientos cincuenta mil coma cinco».
 *
 * Los decimales se dicen dígito por dígito, sin los ceros finales (como ICU). ICU escribe
 * «nove­cientos» (con guion suave) delante de «mil»: aquí va sin él, porque en el PDF
 * puede verse como «nove-cientos».
 */
const UNIDADES = [
  'cero',
  'uno',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
  'diez',
  'once',
  'doce',
  'trece',
  'catorce',
  'quince',
  'dieciséis',
  'diecisiete',
  'dieciocho',
  'diecinueve',
  'veinte',
  'veintiuno',
  'veintidós',
  'veintitrés',
  'veinticuatro',
  'veinticinco',
  'veintiséis',
  'veintisiete',
  'veintiocho',
  'veintinueve',
];
const DECENAS = [
  '',
  '',
  '',
  'treinta',
  'cuarenta',
  'cincuenta',
  'sesenta',
  'setenta',
  'ochenta',
  'noventa',
];
const CENTENAS = [
  '',
  'ciento',
  'doscientos',
  'trescientos',
  'cuatrocientos',
  'quinientos',
  'seiscientos',
  'setecientos',
  'ochocientos',
  'novecientos',
];

/** 1–99; `apocope`: «un»/«veintiún» delante de «mil» o «millones». */
function menorCien(n: number, apocope: boolean): string {
  if (n < 30) {
    if (apocope && n === 1) return 'un';
    if (apocope && n === 21) return 'veintiún';
    return UNIDADES[n];
  }
  const d = Math.floor(n / 10);
  const u = n % 10;
  if (u === 0) return DECENAS[d];
  return `${DECENAS[d]} y ${apocope && u === 1 ? 'un' : UNIDADES[u]}`;
}

/** 1–999. */
function menorMil(n: number, apocope: boolean): string {
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100);
  const resto = n % 100;
  const partes: string[] = [];
  if (c > 0) partes.push(CENTENAS[c]);
  if (resto > 0) partes.push(menorCien(resto, apocope));
  return partes.join(' ');
}

/** 1–999 999. */
function menorMillon(n: number, apocope: boolean): string {
  const miles = Math.floor(n / 1000);
  const resto = n % 1000;
  const partes: string[] = [];
  if (miles === 1) partes.push('mil');
  else if (miles > 1) partes.push(`${menorMil(miles, true)} mil`);
  if (resto > 0) partes.push(menorMil(resto, apocope));
  return partes.join(' ');
}

/** Entero ≥ 0 en escala larga: millones (10⁶) y billones (10¹²). */
function entero(n: bigint): string {
  if (n === 0n) return 'cero';
  const MILLON = 1_000_000n;
  const partes: string[] = [];
  const grupos: Array<[bigint, string, string]> = [
    [MILLON * MILLON * MILLON, 'trillón', 'trillones'],
    [MILLON * MILLON, 'billón', 'billones'],
    [MILLON, 'millón', 'millones'],
  ];
  let resto = n;
  for (const [escala, uno, varios] of grupos) {
    const g = resto / escala;
    resto %= escala;
    if (g === 0n) continue;
    partes.push(g === 1n ? `un ${uno}` : `${entero2(g)} ${varios}`);
  }
  if (resto > 0n) partes.push(menorMillon(Number(resto), false));
  return partes.join(' ');
}

/** Cantidad de millones, billones…: hasta 999 999 con apócope («veintiún millones»). */
function entero2(n: bigint): string {
  return n < 1_000_000n ? menorMillon(Number(n), true) : entero(n);
}

export function phpNumeroEnLetras(valor: string | number): string {
  const texto = String(valor).trim();
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(texto);
  if (!m) return '';
  const negativo = m[1] === '-';
  const parteEntera = BigInt(m[2] || '0');
  const decimales = (m[3] ?? '').replace(/0+$/, '');
  let r = entero(parteEntera);
  if (decimales !== '') r += ` coma ${[...decimales].map((d) => UNIDADES[Number(d)]).join(' ')}`;
  if (negativo && (parteEntera > 0n || decimales !== '')) r = `menos ${r}`;
  return r.charAt(0).toUpperCase() + r.slice(1);
}
