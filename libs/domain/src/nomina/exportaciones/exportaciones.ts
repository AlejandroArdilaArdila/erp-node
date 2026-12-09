import { type CeldaXlsx, Decimal, type HojaXlsx } from '@erp/shared';

/** Fila del detalle de una liquidación tal como la arma `filaDetalleNomina` (detalleNomina). */
export type FilaDetalle = Record<string, unknown>;

/** Límite de filas del Excel del detalle (exportXlsx respondía 413 por encima). */
export const MAXIMO_FILAS_XLSX = 4500;

/** Máximo de liquidaciones en un ZIP o un PDF combinado (el PHP no tenía tope). */
export const MAXIMO_NOMINAS = 60;

const dec = (v: unknown): Decimal => Decimal.desdeValorPhp(v ?? 0);

/** Texto de un campo de la fila ('' si no es texto ni número). */
const texto = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

interface ColumnaXlsx {
  titulo: string;
  campo: string;
  /** Ancho en caracteres. */
  ancho: number;
  dinero?: boolean;
}

/** Columnas de exportXlsx, en el mismo orden y con los mismos títulos del PHP. */
export const COLUMNAS_XLSX: readonly ColumnaXlsx[] = [
  { titulo: 'Nombre Completo', campo: 'fullname', ancho: 50 },
  { titulo: 'Referencia', campo: 't_ref', ancho: 25 },
  { titulo: 'Cedula', campo: 'ue_cedula', ancho: 25 },
  { titulo: 'Días Trabajados', campo: 't_dias_trabajados', ancho: 10 },
  { titulo: 'Salario Devengado', campo: 't_salario_devengado', ancho: 18, dinero: true },
  { titulo: 'Total Extras', campo: 'totalExtras', ancho: 18, dinero: true },
  { titulo: 'Auxilio de Transporte', campo: 't_auxilio_transporte', ancho: 18, dinero: true },
  { titulo: 'Bonificación', campo: 't_bono', ancho: 18, dinero: true },
  { titulo: 'Prima de Servicios', campo: 't_valor_prima_periodo', ancho: 18, dinero: true },
  { titulo: 'Vacaciones', campo: 't_valor_vacaciones_periodo', ancho: 18, dinero: true },
  { titulo: 'Licencias Remuneradas', campo: 't_valor_licencia_periodo', ancho: 18, dinero: true },
  { titulo: 'Otros Devengos', campo: 't_otros_devengos', ancho: 18, dinero: true },
  { titulo: 'Total Devengado', campo: 't_total_devengado', ancho: 18, dinero: true },
  // Pagos que no suman al devengado y van directo al neto
  { titulo: 'Bono Ocasional', campo: 't_bono_ocasional', ancho: 18, dinero: true },
  { titulo: 'Intereses de Cesantías', campo: 't_intereses_cesantias', ancho: 18, dinero: true },
  { titulo: 'Salud', campo: 't_salud', ancho: 18, dinero: true },
  { titulo: 'Pensión', campo: 't_pension', ancho: 18, dinero: true },
  { titulo: 'Fondo de Solidaridad', campo: 't_fondo_solidaridad', ancho: 18, dinero: true },
  { titulo: 'Retención', campo: 't_retencion', ancho: 18, dinero: true },
  { titulo: 'Otras Deducciones', campo: 't_otras_deducciones', ancho: 18, dinero: true },
  { titulo: 'Total Deducido', campo: 't_total_deducido', ancho: 18, dinero: true },
  { titulo: 'Total Neto', campo: 't_total_neto', ancho: 18, dinero: true },
];

/** Valor de una celda: el dinero como número (Excel lo suma), lo demás como texto. */
function celda(c: ColumnaXlsx, v: unknown): CeldaXlsx {
  if (v === null || v === undefined || v === '') return { v: null };
  if (c.dinero) return { v: dec(v).aNumero(), estilo: 'moneda' };
  if (c.campo === 't_dias_trabajados') return { v: dec(v).aNumero() };
  return { v: texto(v) };
}

/**
 * Hoja "Detalle de Nomina" de exportXlsx (DataExporter::exportToXLS): encabezado, una fila por
 * empleado y la fila TOTALES.
 *
 * Corrige Dolibarr: los totales salían solo en las columnas que traía `totals` de detalleNomina
 * (faltaban prima, vacaciones, licencias, otros devengos e intereses de cesantías); ahora todas
 * las columnas de dinero se suman, con Decimal.
 */
export function hojaDetalleNomina(filas: readonly FilaDetalle[]): HojaXlsx {
  const totales = COLUMNAS_XLSX.map((c) =>
    c.dinero ? filas.reduce((s, f) => s.sumar(dec(f[c.campo])), Decimal.CERO) : null,
  );
  const primeraDinero = COLUMNAS_XLSX.findIndex((c) => c.dinero);
  return {
    nombre: 'Detalle de Nomina',
    anchos: COLUMNAS_XLSX.map((c) => c.ancho),
    fijarFila: 1,
    filas: [
      {
        alto: 30,
        celdas: COLUMNAS_XLSX.map((c) => ({ v: c.titulo, estilo: 'encabezado' as const })),
      },
      ...filas.map((f) => ({ celdas: COLUMNAS_XLSX.map((c) => celda(c, f[c.campo])) })),
      {
        alto: 30,
        celdas: COLUMNAS_XLSX.map((_, i): CeldaXlsx => {
          const t = totales[i];
          if (t) return { v: t.aNumero(), estilo: 'negritaMoneda' };
          return i === primeraDinero - 1 ? { v: 'TOTALES', estilo: 'negrita' } : { v: null };
        }),
      },
    ],
  };
}

/**
 * Columnas del PDF del listado (getPdfListPayRoll), con su ancho relativo (el dibujo las ajusta
 * al ancho de la página). Como en exportXlsx, el bono ocasional y los intereses de cesantías van
 * después del total devengado: no suman a él, van directo al neto.
 */
export const COLUMNAS_PDF = [
  { titulo: 'Nombre', ancho: 28 },
  { titulo: 'Cédula', ancho: 18 },
  { titulo: 'Salario Devengado', ancho: 25 },
  { titulo: 'Días Trabajados', ancho: 20 },
  { titulo: 'Horas Extras', ancho: 20 },
  { titulo: 'Auxilio de Transporte', ancho: 22 },
  { titulo: 'Bonificación', ancho: 20 },
  { titulo: 'Otros Devengos', ancho: 22 },
  { titulo: 'Total Devengado', ancho: 22 },
  { titulo: 'Bonificación Ocasional', ancho: 22 },
  { titulo: 'Intereses de Cesantías', ancho: 22 },
  { titulo: 'Salud', ancho: 20 },
  { titulo: 'Pensión', ancho: 20 },
  { titulo: 'Fondo de Solidaridad', ancho: 22 },
  { titulo: 'Retención en la Fuente', ancho: 22 },
  { titulo: 'Otras Deducciones', ancho: 22 },
  { titulo: 'Total Deducciones', ancho: 22 },
  { titulo: 'Pago Neto', ancho: 25 },
] as const;

/** Campos de la fila del detalle que van en el PDF, en el orden de COLUMNAS_PDF (desde la 3.ª). */
const CAMPOS_PDF = [
  't_salario_devengado',
  't_dias_trabajados',
  'totalExtras',
  't_auxilio_transporte',
  't_bono',
  'otrosDevengos',
  't_total_devengado',
  't_bono_ocasional',
  't_intereses_cesantias',
  't_salud',
  't_pension',
  't_fondo_solidaridad',
  't_retencion',
  't_otras_deducciones',
  't_total_deducido',
  't_total_neto',
] as const;

/** Valores del PDF por empleado: nombre, cédula y los 16 valores (texto decimal). */
export interface FilaPdf {
  nombre: string;
  cedula: string;
  valores: string[];
}

/** Una liquidación lista para el PDF: encabezado, filas y la fila "Consolidado". */
export interface NominaPdf {
  ref: string;
  inicio: string;
  fin: string;
  filas: FilaPdf[];
  consolidado: string[];
}

/**
 * Filas y consolidado del PDF de una liquidación (exportPdf → getPdfListPayRoll).
 *
 * Corrige Dolibarr:
 * - La columna "Salario Básico" mostraba el salario devengado (exportPdf no tenía el básico):
 *   ahora se llama "Salario Devengado", que es lo que muestra.
 * - El consolidado de "Bonificación Ocasional" era siempre 0 (variable sin definir), el de
 *   "Retención" sumaba mal por la precedencia de `+` y `?:`, y el de "Otras Deducciones" era el
 *   del último empleado: ahora todas las columnas se suman con Decimal.
 * - Prima, vacaciones, licencias, otros devengos e intereses de cesantías no salían: suman al
 *   devengado pero no tenían columna; ahora van en "Otros Devengos" (todo lo devengado que no es
 *   salario, extras, auxilio ni bonificación), así el devengado cuadra con sus columnas; y los
 *   intereses de cesantías (van al neto) tienen su columna, así el neto también cuadra.
 */
export function nominaPdf(
  liquidacion: Record<string, string | null>,
  filas: readonly FilaDetalle[],
): NominaPdf {
  const valor = (f: FilaDetalle, campo: (typeof CAMPOS_PDF)[number]): Decimal => {
    if (campo !== 'otrosDevengos') return dec(f[campo]);
    return dec(f.t_valor_prima_periodo)
      .sumar(dec(f.t_valor_vacaciones_periodo))
      .sumar(dec(f.t_valor_licencia_periodo))
      .sumar(dec(f.t_otros_devengos));
  };
  const totales = CAMPOS_PDF.map(() => Decimal.CERO);
  const salida = filas.map((f): FilaPdf => {
    const valores = CAMPOS_PDF.map((campo, i) => {
      const v = valor(f, campo);
      totales[i] = (totales[i] ?? Decimal.CERO).sumar(v);
      return v.toString();
    });
    return { nombre: texto(f.fullname), cedula: texto(f.ue_cedula), valores };
  });
  return {
    ref: liquidacion.ref ?? '',
    inicio: (liquidacion.fechainicio ?? '').slice(0, 10),
    fin: (liquidacion.fechafin ?? '').slice(0, 10),
    filas: salida,
    consolidado: totales.map((t) => t.toString()),
  };
}

/** Índice (en `valores`) de la columna de días: va centrada y sin signo de pesos. */
export const INDICE_DIAS = CAMPOS_PDF.indexOf('t_dias_trabajados');

/** Nombre de archivo seguro (como el preg_replace del PHP: solo letras, números, _ y -). */
export function nombreSeguro(texto: string, respaldo: string): string {
  const limpio = texto.replace(/[^a-zA-Z0-9_-]/g, '_');
  return limpio || respaldo;
}

/**
 * Ids de liquidaciones de exportZipNominas / exportMergeNominas: enteros positivos, sin repetir,
 * en el orden pedido. El PHP los recibía como JSON en un texto (`ids`); se acepta el arreglo o
 * ese texto. null si no hay ninguno válido.
 */
export function idsNominas(v: unknown): number[] | null {
  let lista: unknown = v;
  if (typeof v === 'string') {
    try {
      lista = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(lista)) return null;
  const ids: number[] = [];
  for (const x of lista) {
    const n = typeof x === 'number' ? x : typeof x === 'string' ? Number(x.trim()) : NaN;
    if (!Number.isInteger(n) || n <= 0) return null;
    if (!ids.includes(n)) ids.push(n);
  }
  return ids.length > 0 ? ids : null;
}
