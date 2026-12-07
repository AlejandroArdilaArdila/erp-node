/**
 * Piezas comunes de la auditoría de integros para documentos de venta (custom/integros/lib/
 * auditoria_tabs.lib.php y ventas_tabs_cambios.lib.php): el formato de los valores de la foto, los
 * campos adicionales, la diferencia entre dos fotos y el título del evento. Las fotos de cada
 * documento (cotización, pedido) viven en su dominio.
 */

import { dolStringNoHtmlTag } from '../html/concatenar-descripcion.js';

export type FotoAuditoria = Map<string, { etiqueta: string; valor: string }>;

export interface CambioAuditoria {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/** Definición de un campo adicional (llx_extrafields), en el orden de `pos`. */
export interface DefinicionExtra {
  nombre: string;
  etiqueta: string;
  tipo: string;
  /** list = 0: Dolibarr no lo muestra y la foto toma el valor guardado tal cual. */
  visible: boolean;
  calculado: boolean;
  /** Opciones de una lista 'select' (valor → etiqueta), de su param serializado. */
  opciones?: Record<string, string>;
}

/**
 * Las opciones de un campo adicional 'select' desde llx_extrafields.param (serialize de PHP:
 * a:1:{s:7:"options";a:N:{clave;valor;…}}). Las cadenas se leen por su largo en bytes.
 */
export function opcionesSelectExtra(param: string | null): Record<string, string> | undefined {
  const b = Buffer.from(param ?? '', 'utf8');
  const inicio = b.indexOf('s:7:"options";a:');
  if (inicio < 0) return undefined;
  let i = b.indexOf('{', inicio) + 1;
  if (i <= 0) return undefined;
  const leer = (): string | null => {
    const tipo = String.fromCharCode(b[i] ?? 0);
    if (tipo === 'i') {
      const fin = b.indexOf(';', i);
      const v = b.toString('utf8', i + 2, fin);
      i = fin + 1;
      return v;
    }
    if (tipo === 's') {
      const dos = b.indexOf(':', i + 2);
      const largo = Number(b.toString('utf8', i + 2, dos));
      const v = b.toString('utf8', dos + 2, dos + 2 + largo);
      i = dos + 2 + largo + 2;
      return v;
    }
    return null;
  };
  const opciones: Record<string, string> = {};
  while (i < b.length && b[i] !== 0x7d) {
    const clave = leer();
    const valor = leer();
    if (clave === null || valor === null) break;
    opciones[clave] = valor;
  }
  return opciones;
}

/** Fila de *_extrafields: columna → valor guardado (y la etiqueta de las listas sellist). */
export interface FilaExtra {
  valores: Record<string, string | null>;
  etiquetas: Record<string, string>;
}

const esNumerico = (v: string) => /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v);

/** integrosAuditoriaNumero: (string) (float) $v de PHP (precisión 14, sin ceros de sobra). */
export function numeroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const x = Number(v);
  if (!Number.isFinite(x)) return String(v);
  if (x === 0) return '0';
  const [m = '', e = '0'] = x.toExponential(13).split('e');
  const exp = Number(e);
  if (exp < -4 || exp >= 14) {
    const mant = m.replace(/0+$/, '').replace(/\.$/, '.0');
    return `${mant}E${exp < 0 ? '-' : '+'}${Math.abs(exp)}`;
  }
  const s = x.toPrecision(14);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Miles con punto y decimales con coma; `minimo` decimales, sin ceros de sobra más allá. */
function formatoPeso(v: string, minimo: number): string {
  const x = Number(v);
  if (!Number.isFinite(x)) return v;
  const [e = '0', d = ''] = Math.abs(x).toFixed(8).split('.');
  const dec = d.replace(/0+$/, '').padEnd(minimo, '0');
  return `${x < 0 ? '-' : ''}${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${dec ? `,${dec}` : ''}`;
}

/** integrosAuditoriaDinero (price con es_CO): 1.500.000,00 ('' si no hay). */
export function dineroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  return formatoPeso(v, 2);
}

/** dol_print_date(…, 'day') de una fecha AAAA-MM-DD[ HH:MM:SS]: DD/MM/AAAA. */
export function fechaAuditoria(v: string | null | undefined): string {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** dol_print_date(…, 'dayhour'): DD/MM/AAAA HH:MM. */
export const fechaHoraAuditoria = (v: string | null) => {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(v);
  if (!m) return fechaAuditoria(v);
  // FormatDateHourShort de es_CO: %d/%m/%Y %I:%M %p (reloj de 12 horas).
  const h = Number(m[4]);
  const h12 = String(h % 12 === 0 ? 12 : h % 12).padStart(2, '0');
  return `${m[3]}/${m[2]}/${m[1]} ${h12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
};

/** integrosAuditoriaTexto: trim(dol_string_nohtmltag($v)), texto plano en una línea. */
export function textoAuditoria(v: string | null | undefined): string {
  return dolStringNoHtmlTag(v ?? '');
}

/** dol_trunc($s, $n): los primeros n caracteres y "…" si sobran más de uno. */
export const recortarAuditoria = (s: string, n: number) =>
  [...s].length > n + 1 ? `${[...s].slice(0, n).join('')}…` : s;

/** integrosAuditoriaEtiquetaColumna: las columnas conocidas y, si no, la columna legible. */
const ETIQUETAS_COLUMNA: Record<string, string> = {
  alias: 'Alias',
  dni: 'Documento',
  address2: 'Dirección 2',
  vat_number: 'NIT / IVA',
  company: 'Empresa',
  other: 'Otros datos',
  prestashop_address_id: 'ID dirección PrestaShop',
  prestashop_customer_id: 'ID cliente PrestaShop',
};
const etiquetaColumna = (c: string) =>
  ETIQUETAS_COLUMNA[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, ' ');

/** ExtraFields::showOutputField, como lo deja integrosAuditoriaFotoExtras. */
function valorExtra(d: DefinicionExtra, v: string, etiquetaLista: string | undefined): string {
  let texto = '';
  if (d.visible) {
    switch (d.tipo) {
      case 'double':
        texto = v !== '0' ? formatoPeso(v, 0) : v;
        break;
      case 'sellist':
        texto = etiquetaLista ?? '';
        break;
      case 'select':
        texto = d.opciones?.[v] ?? '';
        break;
      case 'date':
        texto = fechaAuditoria(v);
        break;
      case 'datetime':
        texto = fechaHoraAuditoria(v);
        break;
      case 'boolean':
        texto = '';
        break;
      case 'price':
        texto = `${formatoPeso(v, 0)} $`;
        break;
      default:
        texto = v;
    }
  }
  texto = textoAuditoria(texto);
  if (texto === '') texto = v;
  if (esNumerico(texto)) texto = Number(texto) === 0 ? '' : numeroAuditoria(texto);
  return texto;
}

export function fotoExtrasAuditoria(
  f: FotoAuditoria,
  definiciones: DefinicionExtra[],
  fila: FilaExtra | null,
  prefijoCampo: string,
  prefijoEtiqueta = '',
) {
  const definidas = new Set<string>();
  for (const d of definiciones) {
    definidas.add(d.nombre);
    if (d.tipo === 'separate' || d.calculado) continue;
    const v = fila?.valores[d.nombre] ?? null;
    const texto = v === null || v === '' ? '' : valorExtra(d, v, fila?.etiquetas[d.nombre]);
    ponerEnFoto(f, `${prefijoCampo}${d.nombre}`, `${prefijoEtiqueta}${d.etiqueta}`, texto);
  }
  for (const [campo, v] of Object.entries(fila?.valores ?? {})) {
    if (definidas.has(campo) || ['rowid', 'tms', 'fk_object', 'import_key'].includes(campo))
      continue;
    ponerEnFoto(
      f,
      `${prefijoCampo}${campo}`,
      `${prefijoEtiqueta}${etiquetaColumna(campo)}`,
      v ?? '',
    );
  }
}

export function ponerEnFoto(
  f: FotoAuditoria,
  campo: string,
  etiqueta: string,
  valor: string | null | undefined,
) {
  f.set(campo, { etiqueta, valor: (valor ?? '').trim() });
}

/** integrosAuditoriaDiff: los campos que cambiaron, en el orden de las fotos. */
export function diferenciasAuditoria(
  antes: FotoAuditoria,
  despues: FotoAuditoria,
): CambioAuditoria[] {
  const campos = [...new Set([...antes.keys(), ...despues.keys()])];
  const cambios: CambioAuditoria[] = [];
  for (const campo of campos) {
    const a = (antes.get(campo)?.valor ?? '').trim();
    const d = (despues.get(campo)?.valor ?? '').trim();
    if (a === d) continue;
    const etiqueta = despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? '';
    cambios.push({ campo, etiqueta, antes: a, despues: d });
  }
  return cambios;
}

/**
 * integrosVentasTabsTitulo: el título del evento según lo que cambió ('' = el genérico "creado" /
 * "modificado"). `titulos`: estado → título; `femenino`: cotización (a) o pedido (o).
 */
export function tituloVentas(
  cambios: CambioAuditoria[],
  def: { titulos: Record<string, string>; femenino: boolean },
): string {
  const o = def.femenino ? 'a' : 'o';
  const hay = (patron: RegExp, como?: 'agregado' | 'quitado') =>
    cambios.find(
      (c) =>
        patron.test(c.campo) &&
        !(como === 'agregado' && (c.antes !== '' || c.despues === '')) &&
        !(como === 'quitado' && (c.despues !== '' || c.antes === '')),
    );
  if (hay(/^ref$/, 'agregado') || hay(/^ref$/, 'quitado')) return '';
  let c = hay(/^fk_statut$/);
  if (c && def.titulos[c.despues]) return def.titulos[c.despues];
  c = hay(/^(facturado|billed)$/);
  if (c?.despues === 'Sí') return `clasificad${o} como facturad${o}`;
  if (c?.despues === 'No') return `clasificad${o} como no facturad${o}`;
  c = hay(/^vinculo_/, 'agregado');
  if (c) return `documento vinculado (${c.despues})`;
  c = hay(/^vinculo_/, 'quitado');
  if (c) return `vínculo eliminado (${c.antes})`;
  if (hay(/^correo_/, 'agregado')) return `enviad${o} por correo`;
  if (hay(/^contacto_/, 'agregado')) return 'contacto agregado';
  if (hay(/^contacto_/, 'quitado')) return 'contacto eliminado';
  if (hay(/^linea_\d+_producto$/, 'agregado')) return 'línea agregada';
  if (hay(/^linea_\d+_producto$/, 'quitado')) return 'línea eliminada';
  if (hay(/^linea_/)) return 'línea editada';
  return '';
}
