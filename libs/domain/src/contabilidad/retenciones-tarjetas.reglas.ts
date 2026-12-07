import { Decimal, type ValorXlsx } from '@erp/shared';
import { dosDecimales, type LineaNota } from './notas-contables.reglas.js';
import {
  fechaArchivo,
  normalizar,
  numeroArchivo,
  textoCelda,
} from './retenciones-archivos.reglas.js';

/** tipo_nota de las notas que genera la liquidación de tarjetas. */
export const TIPO_NOTA_TARJETAS = 'liquidacion_tarjetas';

/** Campos de la liquidación: el usuario dice en qué columna está cada uno. */
export const CAMPOS_TARJETA = [
  'fecha',
  'bruto',
  'comision',
  'iva_comision',
  'retefuente',
  'reteiva',
  'reteica',
  'iva_ventas',
  'neto',
  'referencia',
] as const;
export type CampoTarjeta = (typeof CAMPOS_TARJETA)[number];

export const MONTOS_TARJETA = [
  'bruto',
  'comision',
  'iva_comision',
  'retefuente',
  'reteiva',
  'reteica',
  'iva_ventas',
  'neto',
] as const;
export type MontoTarjeta = (typeof MONTOS_TARJETA)[number];
/** Montos con dos decimales en texto. */
export type MontosTarjeta = Record<MontoTarjeta, string>;

/** Palabras para reconocer cada columna la primera vez (el encabezado normalizado las contiene). */
const PISTAS: ReadonlyArray<[CampoTarjeta, readonly string[]]> = [
  ['fecha', ['fecha']],
  ['iva_comision', ['iva comision', 'iva de la comision', 'iva sobre comision']],
  ['reteiva', ['reteiva', 'rete iva', 'retencion iva', 'retencion de iva', 'rte iva', 'retiva']],
  ['reteica', ['reteica', 'rete ica', 'retencion ica', 'retencion de ica', 'rte ica', 'retica']],
  [
    'retefuente',
    [
      'retefuente',
      'rete fuente',
      'retencion fuente',
      'retencion en la fuente',
      'rte fte',
      'renta',
      'retfuente',
    ],
  ],
  ['comision', ['comision']],
  ['neto', ['neto', 'abono', 'abonado', 'valor consignado', 'total a pagar']],
  ['iva_ventas', ['iva']],
  [
    'bruto',
    [
      'bruto',
      'valor venta',
      'total venta',
      'valor compra',
      'vr compra',
      'valor transaccion',
      'monto',
      'valor total',
    ],
  ],
  ['referencia', ['referencia', 'autorizacion', 'comprobante', 'recibo', 'terminal']],
];

/** Descuentos de la red y la cuenta de la red donde va cada uno. */
const DESCUENTOS: ReadonlyArray<[MontoTarjeta, keyof CuentasRed, string]> = [
  ['comision', 'cuentaComision', 'comision'],
  ['iva_comision', 'cuentaIvaComision', 'iva comision'],
  ['retefuente', 'cuentaRetefuente', 'retefuente'],
  ['reteiva', 'cuentaReteiva', 'reteiva'],
  ['reteica', 'cuentaReteica', 'reteica'],
];

/** Hasta cuánto (en pesos) se acepta que bruto − descuentos no sea el neto del archivo. */
const TOLERANCIA_CUADRE = Decimal.desdeTexto('1');

export interface CuentasRed {
  cuentaPuente: string;
  cuentaBanco: string;
  cuentaComision: string;
  cuentaIvaComision: string;
  cuentaRetefuente: string;
  cuentaReteiva: string;
  cuentaReteica: string;
}

/** Red o banco de tarjetas con lo que hace falta para armar la nota. */
export interface RedParaNota extends CuentasRed {
  nombre: string;
  idTercero: number;
  idBancoBanco: number | null;
  idBancoPuente: number | null;
  agrupar: 'mes' | 'dia';
}

export interface ColumnaLiquidacion {
  col: number;
  texto: string;
}

export type MapeoTarjeta = Partial<Record<CampoTarjeta, number>>;

export interface FilaLiquidacion extends MontosTarjeta {
  /** Fila del archivo (desde 1). */
  fila: number;
  fecha: string;
  referencia: string;
  estado: 'ok' | 'error';
  mensaje: string;
}

export interface GrupoLiquidacion extends MontosTarjeta {
  /** aaaa-mm o aaaa-mm-dd según cómo agrupe la red. */
  clave: string;
  /** Fecha de la nota: el último día con abono del grupo. */
  fecha: string;
  filas: number;
  /** Mensaje si el periodo de la fecha está cerrado ('' si no). */
  bloqueado: string;
}

/** is_numeric de PHP para un texto de celda. */
function esNumero(v: ValorXlsx): boolean {
  if (typeof v === 'number') return true;
  return /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/.test(String(v));
}

/**
 * Fila de títulos (leerLiquidacion): entre las primeras 15, la que tiene más celdas de texto (no
 * números ni fechas), con al menos dos. Devuelve su índice y sus columnas con texto.
 */
export function encabezadoLiquidacion(crudas: ValorXlsx[][]): {
  indice: number;
  columnas: ColumnaLiquidacion[];
} {
  let indice = -1;
  let mejor = 1;
  for (const [i, celdas] of crudas.slice(0, 15).entries()) {
    let textos = 0;
    for (const c of celdas) {
      const t = textoCelda(c);
      if (t !== '' && !esNumero(c) && fechaArchivo(c) === '') textos++;
    }
    if (textos > mejor) {
      mejor = textos;
      indice = i;
    }
  }
  if (indice < 0)
    throw new Error('No se encontró la fila de títulos de las columnas en el archivo.');
  const columnas: ColumnaLiquidacion[] = [];
  for (const [col, c] of (crudas[indice] ?? []).entries()) {
    const texto = textoCelda(c);
    if (texto !== '') columnas.push({ col, texto });
  }
  return { indice, columnas };
}

/**
 * mapeoSugerido: el guardado de la red (por el texto del encabezado) si reconoce al menos dos
 * columnas; si no, por palabras clave (cada columna se usa una sola vez).
 */
export function mapeoSugerido(
  guardado: Record<string, string> | null,
  columnas: ColumnaLiquidacion[],
): MapeoTarjeta {
  const porTexto = new Map(columnas.map((c) => [normalizar(c.texto), c.col]));
  const mapeo: MapeoTarjeta = {};
  for (const [campo, texto] of Object.entries(guardado ?? {})) {
    const col = porTexto.get(normalizar(texto));
    if ((CAMPOS_TARJETA as readonly string[]).includes(campo) && col !== undefined) {
      mapeo[campo as CampoTarjeta] = col;
    }
  }
  if (Object.keys(mapeo).length >= 2) return mapeo;
  const usadas = new Set<number>();
  const sugerido: MapeoTarjeta = {};
  for (const [campo, pistas] of PISTAS) {
    const c = columnas.find(
      (x) => !usadas.has(x.col) && pistas.some((p) => normalizar(x.texto).includes(p)),
    );
    if (c) {
      sugerido[campo] = c.col;
      usadas.add(c.col);
    }
  }
  return sugerido;
}

/** El mapeo que se guarda en la red: campo → texto del encabezado. */
export function mapeoParaGuardar(
  mapeo: MapeoTarjeta,
  columnas: ColumnaLiquidacion[],
): Record<string, string> {
  const porCol = new Map(columnas.map((c) => [c.col, c.texto]));
  const r: Record<string, string> = {};
  for (const campo of CAMPOS_TARJETA) {
    const col = mapeo[campo];
    const texto = col === undefined ? undefined : porCol.get(col);
    if (texto !== undefined) r[campo] = texto;
  }
  return r;
}

const igual = (a: Decimal, b: Decimal) => !a.mayorQue(b) && !b.mayorQue(a);

/** number_format con punto de miles y coma decimal. */
function formato(d: Decimal, dec: number): string {
  const neg = Decimal.CERO.mayorQue(d);
  const [ent = '0', frac = ''] = d.absoluto().redondear(dec).toString().split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${miles}${dec > 0 ? `,${frac.padEnd(dec, '0')}` : ''}`;
}

/**
 * Filas de la liquidación debajo de los títulos, con su estado. Se saltan las vacías y las de
 * totales o notas al pie (sin fecha y con la palabra «total» o sin valor bruto). Los montos van
 * en valor absoluto y redondeados a `decimales` (0 con PRECIOS_SIN_DECIMALES). Sin columna de neto,
 * el neto es bruto − descuentos.
 *
 * Corrige integros: montos exactos; cuando el archivo trae el neto y bruto − descuentos difiere
 * hasta en $1 (redondeo de la red), la diferencia se lleva a la comisión para que la nota cuadre
 * (integros dejaba la nota descuadrada en ese peso); si la red no tiene cuenta de comisión o la
 * comisión quedaría negativa, la fila queda en error.
 */
export function filasLiquidacion(
  crudas: ValorXlsx[][],
  indiceEncabezado: number,
  mapeo: MapeoTarjeta,
  red: CuentasRed,
  decimales: number,
): FilaLiquidacion[] {
  const filas: FilaLiquidacion[] = [];
  for (let i = indiceEncabezado + 1; i < crudas.length; i++) {
    const celdas = crudas[i] ?? [];
    const v = (campo: CampoTarjeta): ValorXlsx | undefined => {
      const col = mapeo[campo];
      return col === undefined ? undefined : celdas[col];
    };
    const todo = celdas.map((c) => textoCelda(c)).join('');
    if (todo === '') continue;
    const fecha = fechaArchivo(v('fecha'));
    const m = {} as Record<MontoTarjeta, Decimal>;
    for (const k of MONTOS_TARJETA) {
      m[k] = (numeroArchivo(v(k)) ?? Decimal.CERO).absoluto().redondear(decimales);
    }
    if (fecha === '' && (/total/i.test(todo) || igual(m.bruto, Decimal.CERO))) continue;
    const errores: string[] = [];
    const notas: string[] = [];
    if (fecha === '') errores.push('fecha no válida');
    if (!m.bruto.mayorQue(Decimal.CERO)) errores.push('sin valor bruto');
    const descuentos = () =>
      m.comision.sumar(m.iva_comision).sumar(m.retefuente).sumar(m.reteiva).sumar(m.reteica);
    if (mapeo.neto === undefined) {
      m.neto = m.bruto.restar(descuentos()).redondear(decimales);
    } else {
      const diferencia = m.bruto.restar(descuentos()).restar(m.neto);
      if (diferencia.absoluto().mayorQue(TOLERANCIA_CUADRE)) {
        errores.push(
          `no cuadra: bruto − descuentos = ${formato(m.bruto.restar(descuentos()), decimales)} y el neto dice ${formato(m.neto, decimales)}`,
        );
      } else if (!igual(diferencia, Decimal.CERO)) {
        const comision = m.comision.sumar(diferencia);
        if (red.cuentaComision.trim() === '' || Decimal.CERO.mayorQue(comision)) {
          errores.push(
            `no cuadra por ${formato(diferencia, decimales)}: bruto − descuentos = ${formato(m.bruto.restar(descuentos()), decimales)} y el neto dice ${formato(m.neto, decimales)}`,
          );
        } else {
          m.comision = comision;
          notas.push(`diferencia de redondeo de ${formato(diferencia, decimales)} en la comisión`);
        }
      }
    }
    if (Decimal.CERO.mayorQue(m.neto)) errores.push('el neto queda negativo');
    for (const [k, cuenta, nombre] of DESCUENTOS) {
      if (m[k].mayorQue(Decimal.CERO) && red[cuenta].trim() === '') {
        errores.push(`la red no tiene cuenta de ${nombre}`);
      }
    }
    const montos = {} as MontosTarjeta;
    for (const k of MONTOS_TARJETA) montos[k] = dosDecimales(m[k]);
    filas.push({
      fila: i + 1,
      fecha,
      referencia: textoCelda(v('referencia')).slice(0, 100),
      ...montos,
      estado: errores.length > 0 ? 'error' : 'ok',
      mensaje: (errores.length > 0 ? errores : notas).join('; '),
    });
  }
  return filas;
}

function sumarMontos(filas: ReadonlyArray<MontosTarjeta>): MontosTarjeta {
  const t = {} as MontosTarjeta;
  for (const k of MONTOS_TARJETA) {
    t[k] = dosDecimales(filas.reduce((s, f) => s.sumar(Decimal.desdeTexto(f[k])), Decimal.CERO));
  }
  return t;
}

/** Totales de las filas sin error. */
export function totalesLiquidacion(filas: FilaLiquidacion[]): MontosTarjeta {
  return sumarMontos(filas.filter((f) => f.estado === 'ok'));
}

/**
 * Una nota por mes (fecha = último día con abono del mes) o una por día, según la red; en orden de
 * fecha. `bloqueado` queda vacío: lo llena quien conoce los periodos cerrados.
 */
export function gruposLiquidacion(
  filas: FilaLiquidacion[],
  agrupar: 'mes' | 'dia',
): GrupoLiquidacion[] {
  const porClave = new Map<string, FilaLiquidacion[]>();
  for (const f of filas) {
    if (f.estado !== 'ok') continue;
    const clave = agrupar === 'dia' ? f.fecha : f.fecha.slice(0, 7);
    porClave.set(clave, [...(porClave.get(clave) ?? []), f]);
  }
  return [...porClave.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([clave, fs]) => ({
      clave,
      fecha: fs.reduce((max, f) => (f.fecha > max ? f.fecha : max), ''),
      filas: fs.length,
      ...sumarMontos(fs),
      bloqueado: '',
    }));
}

/** Observación de la nota de un grupo. */
export function observacionLiquidacion(
  red: Pick<RedParaNota, 'nombre' | 'agrupar'>,
  g: Pick<GrupoLiquidacion, 'fecha' | 'filas'>,
  nota: string,
): string {
  const cuando =
    red.agrupar === 'dia'
      ? `${g.fecha.slice(8, 10)}/${g.fecha.slice(5, 7)}/${g.fecha.slice(0, 4)}`
      : g.fecha.slice(0, 7);
  return `Liquidación de tarjetas ${red.nombre} · ${cuando} · ${g.filas} abono(s)${
    nota.trim() !== '' ? ` · ${nota.trim()}` : ''
  }`;
}

/**
 * Líneas de la nota de un grupo (lineasNota), todas con la red como tercero: débito al banco
 * (neto, con el banco donde abona), comisión (base bruto), IVA de la comisión (base comisión),
 * retención en la fuente (base bruto), ReteIVA (base IVA de las ventas), ReteICA (base bruto) y
 * crédito a la cuenta puente (bruto, con su banco o caja si la tiene).
 */
export function lineasNotaTarjetas(
  red: RedParaNota,
  g: MontosTarjeta,
  nombresCuentas: ReadonlyMap<string, string>,
): LineaNota[] {
  const descripcion = `Liquidación de tarjetas ${red.nombre}`.slice(0, 255);
  const lin = (
    cuenta: string,
    detalle: string,
    debito: string,
    credito: string,
    base: string,
    idBanco: number | null,
  ): LineaNota => ({
    cuenta,
    nombreCuenta: nombresCuentas.get(cuenta) ?? null,
    tipoTercero: 2,
    idTercero: red.idTercero,
    tercero: null,
    idCentroCostos: null,
    centroCostos: null,
    base,
    detalle,
    descripcion,
    debito,
    credito,
    idBanco,
  });
  const mayor = (v: string) => Decimal.desdeTexto(v).mayorQue(Decimal.CERO);
  const l: LineaNota[] = [];
  if (mayor(g.neto)) {
    l.push(lin(red.cuentaBanco, 'Abono neto de la red', g.neto, '0.00', '0.00', red.idBancoBanco));
  }
  if (mayor(g.comision)) {
    l.push(lin(red.cuentaComision, 'Comisión de la red', g.comision, '0.00', g.bruto, null));
  }
  if (mayor(g.iva_comision)) {
    l.push(
      lin(red.cuentaIvaComision, 'IVA de la comisión', g.iva_comision, '0.00', g.comision, null),
    );
  }
  if (mayor(g.retefuente)) {
    l.push(
      lin(
        red.cuentaRetefuente,
        'Retención en la fuente de la red',
        g.retefuente,
        '0.00',
        g.bruto,
        null,
      ),
    );
  }
  if (mayor(g.reteiva)) {
    l.push(lin(red.cuentaReteiva, 'ReteIVA de la red', g.reteiva, '0.00', g.iva_ventas, null));
  }
  if (mayor(g.reteica)) {
    l.push(lin(red.cuentaReteica, 'ReteICA de la red', g.reteica, '0.00', g.bruto, null));
  }
  l.push(
    lin(
      red.cuentaPuente,
      'Ventas con tarjeta liquidadas',
      '0.00',
      g.bruto,
      '0.00',
      red.idBancoPuente,
    ),
  );
  return l;
}

/** Extensiones admitidas para guardar una liquidación pendiente. */
export const EXTENSIONES_PENDIENTE = ['pdf', 'xlsx', 'xls', 'csv', 'txt', 'png', 'jpg', 'jpeg'];

/**
 * Tipo real del archivo por su contenido (integros usaba mime_content_type): PDF, imagen, libro
 * de Office (zip u OLE) o texto. Devuelve si concuerda con la extensión.
 */
export function contenidoConcuerda(ext: string, datos: Buffer): boolean {
  const empieza = (firma: number[]) => firma.every((b, i) => datos[i] === b);
  switch (ext) {
    case 'pdf':
      return empieza([0x25, 0x50, 0x44, 0x46]);
    case 'png':
      return empieza([0x89, 0x50, 0x4e, 0x47]);
    case 'jpg':
    case 'jpeg':
      return empieza([0xff, 0xd8, 0xff]);
    case 'xlsx':
      return empieza([0x50, 0x4b, 0x03, 0x04]);
    case 'xls':
      return empieza([0xd0, 0xcf, 0x11, 0xe0]) || empieza([0x50, 0x4b, 0x03, 0x04]);
    case 'csv':
    case 'txt':
      return !datos.subarray(0, 4096).includes(0);
    default:
      return false;
  }
}
