import { Decimal, leerPrimeraHojaXlsx, type ValorXlsx } from '@erp/shared';
import { type TipoRetencion } from './retenciones-recibidas.reglas.js';

/**
 * Lectura de los archivos que sube el usuario en Retenciones que me practicaron
 * (lib/retenciones_recibidas.lib.php de integros): Excel o CSV, fechas y números escritos de varias
 * formas. Los montos salen exactos (integros los pasaba por float).
 */

/** Texto sin tildes, en minúscula y con espacios simples (retRecNormalizar). */
export function normalizar(t: ValorXlsx | undefined): string {
  return (t === null || t === undefined ? '' : String(t))
    .trim()
    .toLowerCase()
    .replace(/[áéíóúüñ._]/g, (c) =>
      c === '.'
        ? ''
        : c === '_'
          ? ' '
          : ({ á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', ü: 'u', ñ: 'n' }[c] ?? c),
    )
    .replace(/\s+/g, ' ');
}

const fechaValida = (a: number, m: number, d: number): boolean => {
  if (a < 1900 || a > 2999 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(a, m, 0)).getUTCDate();
};
const dos = (n: number) => String(n).padStart(2, '0');

/** retRecFecha: número de serie de Excel, aaaa-mm-dd o dd/mm/aaaa (con / o -). '' si no es válida. */
export function fechaArchivo(v: ValorXlsx | undefined): string {
  if (v === null || v === undefined || typeof v === 'boolean') return '';
  const s = String(v).trim();
  if (s === '') return '';
  const serie = typeof v === 'number' ? v : /^\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
  if (serie > 20000 && serie < 80000) {
    return new Date(Math.round((serie - 25569) * 86400) * 1000).toISOString().slice(0, 10);
  }
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (m && fechaValida(Number(m[1]), Number(m[2]), Number(m[3]))) {
    return `${m[1]}-${dos(Number(m[2]))}-${dos(Number(m[3]))}`;
  }
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s);
  if (m && fechaValida(Number(m[3]), Number(m[2]), Number(m[1]))) {
    return `${m[3]}-${dos(Number(m[2]))}-${dos(Number(m[1]))}`;
  }
  return '';
}

/**
 * retRecNumero: admite 1.234.567,89 / 1,234,567.89 / 1234567.89 / 285.000 / 2,5 / $ -1.000 /
 * (1.000) negativo. Exacto; null si no hay número.
 */
export function numeroArchivo(v: ValorXlsx | undefined): Decimal | null {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Decimal.desdeTexto(String(v)) : null;
  const negativo = /^\s*\(.*\)\s*$/.test(v);
  let s = v.replace(/[^\d,.-]/g, '');
  if (s === '' || s === '-') return null;
  const signo = s.startsWith('-') !== negativo ? '-' : '';
  s = s.replace(/-/g, '');
  if (s === '') return null;
  const coma = s.lastIndexOf(',');
  const punto = s.lastIndexOf('.');
  let limpio: string;
  if (coma >= 0 && punto >= 0) {
    // Con los dos, el último es el decimal.
    const dec = coma > punto ? ',' : '.';
    limpio = s
      .split(dec === ',' ? '.' : ',')
      .join('')
      .replace(',', '.');
  } else if (coma >= 0 || punto >= 0) {
    // Un solo separador: de miles si se repite o si lo siguen exactamente tres dígitos (285.000).
    const sep = coma >= 0 ? ',' : '.';
    const miles = s.split(sep).length > 2 || new RegExp(`\\${sep}\\d{3}$`).test(s);
    limpio = miles ? s.split(sep).join('') : s.replace(sep, '.');
  } else {
    limpio = s;
  }
  if (!/^\d*(\.\d*)?$/.test(limpio) || !/\d/.test(limpio)) return null;
  return Decimal.desdeTexto(`${signo}${limpio}`);
}

/** Texto de una celda tal como se ve ('' si vacía). */
export function textoCelda(v: ValorXlsx | undefined): string {
  return v === null || v === undefined ? '' : String(v).trim();
}

/** Decodifica UTF-8 y, si no es UTF-8 válido, ISO-8859-1 (como integros). */
function decodificar(datos: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(datos);
  } catch {
    return datos.toString('latin1');
  }
}

/** Una línea CSV con comillas dobles (fgetcsv). */
function partirCsv(texto: string, sep: string): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = '';
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i] ?? '';
    if (comillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else comillas = false;
      } else campo += c;
      continue;
    }
    if (c === '"' && campo === '') comillas = true;
    else if (c === sep) {
      fila.push(campo);
      campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = '';
    } else campo += c;
  }
  if (campo !== '' || fila.length > 0) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas;
}

/**
 * retRecLeerFilas: filas de un .xlsx (primera hoja) o .csv/.txt (separador ; , o tabulador, el que
 * más aparezca en la primera línea). Índice 0 = fila 1 del archivo. Lanza con el mensaje para el
 * usuario si el formato no sirve.
 */
export function leerFilasArchivo(datos: Buffer, nombre: string): ValorXlsx[][] {
  const ext = nombre.includes('.') ? (nombre.split('.').pop()?.toLowerCase() ?? '') : '';
  if (ext === 'xlsx') {
    try {
      return leerPrimeraHojaXlsx(datos);
    } catch {
      throw new Error('No se pudo leer el archivo: no parece un libro de Excel (.xlsx).');
    }
  }
  if (ext === 'csv' || ext === 'txt') {
    const texto = decodificar(datos).replace(/^\uFEFF/, '');
    const primera = texto.split(/\r?\n/, 1)[0] ?? '';
    const cuenta = (c: string) => primera.split(c).length - 1;
    const sep = [';', ',', '\t'].reduce((a, b) => (cuenta(b) > cuenta(a) ? b : a));
    return partirCsv(texto, sep);
  }
  throw new Error('El archivo debe ser Excel (.xlsx) o CSV.');
}

/** tipoExcel: renta, IVA o ICA por las palabras del texto ('' si no se reconoce). */
export function tipoArchivo(v: ValorXlsx | undefined): TipoRetencion | '' {
  const t = normalizar(v);
  if (t === '') return '';
  if (t.includes('iva')) return 'iva';
  if (t.includes('ica') || t.includes('industria')) return 'ica';
  if (t.includes('renta') || t.includes('fuente')) return 'renta';
  return '';
}

/** Encabezado normalizado → campo del certificado (COLUMNAS_EXCEL). */
export const COLUMNAS_CERTIFICADOS: Record<string, CampoCertificado> = {
  nit: 'nit',
  'nit agente': 'nit',
  'nit del agente': 'nit',
  identificacion: 'nit',
  tipo: 'tipo',
  impuesto: 'tipo',
  'tipo de retencion': 'tipo',
  municipio: 'municipio',
  ciudad: 'municipio',
  desde: 'desde',
  'fecha desde': 'desde',
  'periodo desde': 'desde',
  hasta: 'hasta',
  'fecha hasta': 'hasta',
  'periodo hasta': 'hasta',
  base: 'base',
  'valor base': 'base',
  valor: 'valor',
  'valor retenido': 'valor',
  retencion: 'valor',
  numero: 'numero',
  'numero del certificado': 'numero',
  certificado: 'numero',
  expedicion: 'expedicion',
  'fecha de expedicion': 'expedicion',
  recibido: 'recibido',
  'fecha de recibido': 'recibido',
  nota: 'nota',
  observacion: 'nota',
};

export type CampoCertificado =
  | 'nit'
  | 'tipo'
  | 'municipio'
  | 'desde'
  | 'hasta'
  | 'base'
  | 'valor'
  | 'numero'
  | 'expedicion'
  | 'recibido'
  | 'nota';

/** Columnas de la plantilla, en orden, con su ejemplo. */
export const PLANTILLA_CERTIFICADOS = [
  'NIT',
  'Tipo',
  'Municipio',
  'Desde',
  'Hasta',
  'Base',
  'Valor retenido',
  'Número del certificado',
  'Fecha de expedición',
  'Fecha de recibido',
  'Nota',
] as const;

export const MAX_CERTIFICADOS_ARCHIVO = 2000;

/**
 * leerArchivoCertificados: el encabezado es la primera fila con NIT y Valor; cada fila siguiente
 * con algo escrito sale con su número de fila del archivo.
 */
export function filasCertificados(
  crudas: readonly ValorXlsx[][],
): Array<{ fila: number; campos: Partial<Record<CampoCertificado, ValorXlsx>> }> {
  let mapa: Map<number, CampoCertificado> | null = null;
  const salida: Array<{ fila: number; campos: Partial<Record<CampoCertificado, ValorXlsx>> }> = [];
  crudas.forEach((celdas, i) => {
    if (mapa === null) {
      const m = new Map<number, CampoCertificado>();
      const usados = new Set<CampoCertificado>();
      celdas.forEach((c, col) => {
        const campo = COLUMNAS_CERTIFICADOS[normalizar(c)];
        if (campo && !usados.has(campo)) {
          m.set(col, campo);
          usados.add(campo);
        }
      });
      if (usados.has('nit') && usados.has('valor')) mapa = m;
      return;
    }
    const campos: Partial<Record<CampoCertificado, ValorXlsx>> = {};
    let algo = false;
    for (const [col, campo] of mapa) {
      const v = celdas[col] ?? null;
      campos[campo] = v;
      if (textoCelda(v) !== '') algo = true;
    }
    if (algo) salida.push({ fila: i + 1, campos });
  });
  if (mapa === null) {
    throw new Error(
      'No se encontró el encabezado: el archivo debe tener al menos las columnas NIT y Valor retenido. Descargue la plantilla.',
    );
  }
  if (salida.length > MAX_CERTIFICADOS_ARCHIVO) {
    throw new Error('El archivo tiene más de 2.000 certificados: divídalo en varios.');
  }
  return salida;
}

/** NIT sin dígito de verificación ni separadores ('' si no tiene dígitos). */
export function nitBase(nit: ValorXlsx | undefined): string {
  return textoCelda(nit)
    .replace(/-\s*\d\s*$/, '')
    .replace(/\D/g, '');
}
