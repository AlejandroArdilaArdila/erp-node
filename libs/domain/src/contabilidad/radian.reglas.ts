import type { ValorXlsx } from '@erp/shared';
import type { RegistroRadian } from './radian.repositorio.js';

/** Tope del archivo que se sube (INTEGROS_RADIAN_MAX_BYTES). */
export const MAX_BYTES_RADIAN = 15_728_640;

/** Columnas que debe traer el listado, con el encabezado normalizado. */
export const COLUMNAS_RADIAN = [
  'cufe/cude',
  'tipo de documento',
  'folio',
  'prefijo',
  'fecha emision',
  'nit emisor',
  'nombre emisor',
  'nit receptor',
  'total',
  'estado',
  'grupo',
] as const;

/** Estados de un documento de la DIAN frente a las compras (integrosRadianDocumentos). */
export const ESTADOS_RADIAN = [
  'causada',
  'faltante',
  'borrador',
  'anulada',
  'revisada',
  'rechazada',
] as const;
export type EstadoRadian = (typeof ESTADOS_RADIAN)[number];

/** (string) de PHP sobre un valor leído del Excel. */
function comoTexto(v: ValorXlsx | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? '1' : '';
  return String(v);
}

/** trim() de PHP: espacios, tabulaciones, saltos, NUL y tabulación vertical. */
const ESPACIOS_PHP = new Set([' ', '\t', '\n', '\r', '\0', '\v']);
function recortar(texto: string): string {
  let i = 0;
  let f = texto.length;
  while (i < f && ESPACIOS_PHP.has(texto.charAt(i))) i++;
  while (f > i && ESPACIOS_PHP.has(texto.charAt(f - 1))) f--;
  return texto.slice(i, f);
}

/** integrosRadianNormalizarEncabezado: minúscula, sin tildes en las vocales. */
export function normalizarEncabezado(v: ValorXlsx | undefined): string {
  const tildes: Record<string, string> = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' };
  return recortar(comoTexto(v))
    .toLowerCase()
    .replace(/[áéíóú]/g, (c) => tildes[c] ?? c);
}

/** integrosRadianNormalizarNit: sin dígito de verificación ni separadores. */
export function normalizarNitRadian(v: ValorXlsx | undefined): string {
  const texto = typeof v === 'number' ? v.toFixed(0) : comoTexto(v);
  return (recortar(texto).split('-')[0] ?? '').replace(/\D/g, '');
}

function fechaExiste(a: number, m: number, d: number): boolean {
  const f = new Date(Date.UTC(a, m - 1, d));
  return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
}
const dos = (x: number) => String(x).padStart(2, '0');
const esNumerico = (texto: string) => /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(texto);

/**
 * Número de serie de Excel (sistema 1900) → [año, mes, día, segundos del día], como
 * Date::excelToDateTimeObject de PhpSpreadsheet (antes del 1 de marzo de 1900 cuenta el 29 de
 * febrero que Excel inventa).
 */
function desdeSerie(serie: number): { fecha: string; segundos: number } | null {
  if (!Number.isFinite(serie)) return null;
  const dias = Math.floor(serie);
  const base = serie < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const f = new Date(base + dias * 86_400_000);
  if (f.getUTCFullYear() > 9999 || f.getUTCFullYear() < 1) return null;
  return {
    fecha: `${f.getUTCFullYear()}-${dos(f.getUTCMonth() + 1)}-${dos(f.getUTCDate())}`,
    segundos: Math.floor((serie - dias) * 86_400 + 1e-6),
  };
}

/** integrosRadianFecha: serial de Excel, 'AAAA-MM-DD…' o 'DD/MM/AAAA…'; '' si no sirve. */
export function fechaRadian(v: ValorXlsx | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number' || (typeof v === 'string' && esNumerico(v))) {
    return desdeSerie(Number(v))?.fecha ?? '';
  }
  const texto = recortar(comoTexto(v));
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto);
  if (m && fechaExiste(Number(m[1]), Number(m[2]), Number(m[3]))) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(texto);
  if (m && fechaExiste(Number(m[3]), Number(m[2]), Number(m[1]))) {
    return `${m[3]}-${dos(Number(m[2]))}-${dos(Number(m[1]))}`;
  }
  return '';
}

/**
 * Fecha y hora de recepción: 'AAAA-MM-DD HH:MM[:SS]', 'DD/MM/AAAA HH:MM[:SS]' o serial de Excel;
 * null si no hay o no se entiende.
 *
 * Corrige integros: leía el texto con strtotime, que toma 05/01/2026 como 1 de mayo (mes/día) y
 * descarta los días mayores a 12; y el serial de Excel se perdía.
 */
export function horaRecepcion(v: ValorXlsx | undefined): string | null {
  const texto = recortar(comoTexto(v));
  if (texto === '') return null;
  if (typeof v === 'number' || esNumerico(texto)) {
    const r = desdeSerie(Number(texto));
    if (!r) return null;
    const h = Math.floor(r.segundos / 3600);
    const mi = Math.floor((r.segundos % 3600) / 60);
    return `${r.fecha} ${dos(h)}:${dos(mi)}:${dos(r.segundos % 60)}`;
  }
  const fecha = fechaRadian(texto);
  if (fecha === '') return null;
  const hora = /[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(texto);
  if (!hora) return `${fecha} 00:00:00`;
  const [h, mi, se] = [Number(hora[1]), Number(hora[2]), Number(hora[3] ?? 0)];
  if (h > 23 || mi > 59 || se > 59) return null;
  return `${fecha} ${dos(h)}:${dos(mi)}:${dos(se)}`;
}

/** (float) de PHP: número, o el número al comienzo del texto (0 si no hay). */
function comoNumero(v: ValorXlsx | undefined): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(comoTexto(v));
  return m ? Number(m[0]) : 0;
}

/** Número de factura: un folio numérico con decimales se redondea (number_format(…, 0)). */
function comoFolio(v: ValorXlsx | undefined): string {
  return typeof v === 'number' ? v.toFixed(0) : recortar(comoTexto(v));
}

/** dol_trunc(texto, n, 'right', 'UTF-8', 1, 1): corta a n caracteres sin agregar puntos. */
const cortar = (texto: string, n: number) => [...texto].slice(0, n).join('');

export interface ListadoRadian {
  /** Documentos recibidos por la empresa, uno por CUFE (el último gana). */
  registros: RegistroRadian[];
  otroGrupo: number;
  /** NIT de receptor de otras empresas, en el orden en que aparecen, y cuántas filas traían. */
  otrosNit: Map<string, number>;
  invalidas: number;
}

/**
 * Lee las filas del listado (integrosRadianCargar sin guardar): busca el encabezado en las
 * primeras 10 filas por nombre (el orden de las columnas puede cambiar) y se queda con los
 * documentos recibidos por la empresa. Devuelve un texto de error si el archivo no sirve.
 */
export function leerListadoRadian(
  filas: ValorXlsx[][],
  nitEmpresa: string,
): ListadoRadian | { error: string } {
  let columnas: Map<string, number> | null = null;
  let inicio = 0;
  for (let i = 0; i < Math.min(10, filas.length); i++) {
    const mapa = new Map<string, number>();
    (filas[i] ?? []).forEach((v, k) => mapa.set(normalizarEncabezado(v), k));
    if (mapa.has('cufe/cude')) {
      columnas = mapa;
      inicio = i + 1;
      break;
    }
  }
  const faltan = COLUMNAS_RADIAN.filter((c) => !columnas?.has(c));
  if (!columnas || faltan.length) {
    return {
      error: `Este archivo no parece el listado de la DIAN. Faltan las columnas: ${faltan.join(', ')}.`,
    };
  }
  const col = columnas;
  const celda = (f: ValorXlsx[], nombre: string): ValorXlsx | undefined => {
    const k = col.get(nombre);
    return k === undefined ? undefined : f[k];
  };

  const registros = new Map<string, RegistroRadian>();
  const otrosNit = new Map<string, number>();
  let otroGrupo = 0;
  let invalidas = 0;
  for (const f of filas.slice(inicio)) {
    const cufe = recortar(comoTexto(celda(f, 'cufe/cude'))).toLowerCase();
    if (cufe === '') continue;
    if (normalizarEncabezado(celda(f, 'grupo')) !== 'recibido') {
      otroGrupo++;
      continue;
    }
    const receptor = normalizarNitRadian(celda(f, 'nit receptor'));
    if (receptor !== nitEmpresa) {
      otrosNit.set(receptor, (otrosNit.get(receptor) ?? 0) + 1);
      continue;
    }
    const fecha = fechaRadian(celda(f, 'fecha emision'));
    if (fecha === '' || [...cufe].length > 128) {
      invalidas++;
      continue;
    }
    registros.set(cufe, {
      cufe,
      tipo: cortar(recortar(comoTexto(celda(f, 'tipo de documento'))), 100),
      prefijo: cortar(recortar(comoTexto(celda(f, 'prefijo'))), 30),
      folio: cortar(comoFolio(celda(f, 'folio')), 50),
      divisa: cortar(recortar(comoTexto(celda(f, 'divisa'))), 10),
      fecha,
      recepcion: col.has('fecha recepcion') ? horaRecepcion(celda(f, 'fecha recepcion')) : null,
      nit: cortar(normalizarNitRadian(celda(f, 'nit emisor')), 30),
      nombre: cortar(recortar(comoTexto(celda(f, 'nombre emisor'))), 255),
      iva: String(col.has('iva') ? comoNumero(celda(f, 'iva')) : 0),
      total: String(comoNumero(celda(f, 'total'))),
      estado: cortar(recortar(comoTexto(celda(f, 'estado'))), 100),
    });
  }
  return { registros: [...registros.values()], otroGrupo, otrosNit, invalidas };
}

/**
 * Estado de un documento de la DIAN frente a la compra que le corresponde (integrosRadianDocumentos):
 * rechazada por la DIAN, causada (compra validada o pagada), revisada (marcada: no se causa),
 * borrador, anulada o faltante.
 */
export function estadoRadian(
  estadoDian: string,
  revisado: boolean,
  estadoCompra: number | null,
): EstadoRadian {
  if (estadoDian.toLowerCase().includes('rechaz')) return 'rechazada';
  if (estadoCompra === 1 || estadoCompra === 2) return 'causada';
  if (revisado) return 'revisada';
  if (estadoCompra === 0) return 'borrador';
  if (estadoCompra !== null) return 'anulada';
  return 'faltante';
}

/** integrosRadianNormalizarNit: NIT sin dígito de verificación ni separadores. */
export const normalizarNit = (nit: string) => (nit.trim().split('-')[0] ?? '').replace(/\D/g, '');
/** integrosRadianNormalizarNumero: solo letras y números, en mayúscula. */
export const normalizarNumero = (numero: string) =>
  numero.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
