/**
 * Fotos y diferencias de la auditoría global de integros (auditoria_tabs.lib.php y
 * nomina_viaticos_tabs_cambios.lib.php), con el mismo formato de valores que el PHP.
 */

/** Un cambio de la auditoría ({campo, etiqueta, antes, despues}). */
export interface CambioAuditoria {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/** Foto: campo → {etiqueta, valor}, en el orden en que se toma. */
export type Foto = Map<string, { etiqueta: string; valor: string }>;

const trimPhp = (v: string) => v.replace(/^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g, '');

/** integrosAuditoriaPoner: el valor se guarda recortado. */
export function poner(f: Foto, campo: string, etiqueta: string, valor: string | null): void {
  f.set(campo, { etiqueta, valor: trimPhp(valor ?? '') });
}

/** integrosAuditoriaDiff: lo que cambió entre dos fotos (lo que falta en una vale vacío). */
export function diferencias(antes: Foto, despues: Foto): CambioAuditoria[] {
  const campos = [...new Set([...antes.keys(), ...despues.keys()])];
  const salida: CambioAuditoria[] = [];
  for (const campo of campos) {
    const a = trimPhp(antes.get(campo)?.valor ?? '');
    const d = trimPhp(despues.get(campo)?.valor ?? '');
    if (a === d) continue;
    const etiqueta = despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? '';
    salida.push({ campo, etiqueta, antes: a, despues: d });
  }
  return salida;
}

/** Parte numérica inicial de un texto, como (float) de PHP: [signo, entero, fracción] o null (vale 0). */
function numeroPhp(v: string): { negativo: boolean; entero: string; fraccion: string } | null {
  const m = /^[ \t\n\r\v\f]*([+-]?)(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(v);
  if (!m) return null;
  if (m[3]) {
    // Notación científica (no la usan los valores de nómina): se pasa por Number.
    const n = Number(`${m[1]}${m[2]}${m[3]}`);
    const [e = '0', f = ''] = Math.abs(n).toFixed(10).split('.');
    return { negativo: n < 0, entero: e, fraccion: f };
  }
  const [e = '', f = ''] = m[2].split('.');
  return { negativo: m[1] === '-', entero: e === '' ? '0' : e, fraccion: f };
}

/** Miles con punto (number_format de PHP con separador '.'). */
const miles = (entero: string) =>
  entero.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Redondea la fracción a 2 cifras (mitad hacia arriba, como round() de PHP) sobre texto. */
function redondear2(entero: string, fraccion: string): { entero: string; fraccion: string } {
  const f = (fraccion + '000').slice(0, 3);
  let centesimos = BigInt(entero) * 100n + BigInt(f.slice(0, 2));
  if (Number(f[2]) >= 5) centesimos += 1n;
  const s = centesimos.toString().padStart(3, '0');
  return { entero: s.slice(0, -2), fraccion: s.slice(-2) };
}

/** nominaViaticosDinero: "$ 1.234.567" (con ",50" si tiene centavos); '' si no hay valor. */
export function dineroNomina(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const n = numeroPhp(String(v));
  if (!n) return '$ 0';
  const r = redondear2(n.entero, n.fraccion);
  const conCentavos = /[1-9]/.test(n.fraccion);
  const cero = /^0*$/.test(r.entero) && (!conCentavos || r.fraccion === '00');
  const signo = n.negativo && !cero ? '-' : '';
  return conCentavos
    ? `$ ${signo}${miles(r.entero)},${r.fraccion}`
    : `$ ${signo}${miles(n.entero)}`;
}

/** integrosAuditoriaNumero: (string)(float) — enteros sin decimales; '' si no hay valor. */
export function numeroAuditoria(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const n = numeroPhp(String(v));
  if (!n) return '0';
  const entero = n.entero.replace(/^0+(?=\d)/, '');
  const fraccion = n.fraccion.replace(/0+$/, '');
  const cero = entero === '0' && fraccion === '';
  return `${n.negativo && !cero ? '-' : ''}${entero}${fraccion ? `.${fraccion}` : ''}`;
}

/** nominaViaticosFecha: dd/mm/aaaa ('' si no hay fecha o es 0000-00-00). */
export function fechaNomina(v: string | null | undefined): string {
  const s = v ?? '';
  if (s === '' || s.startsWith('0000-00-00')) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}
