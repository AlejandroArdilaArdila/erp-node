import { Decimal, type PhpJson, PhpDecimal, phpEntero, phpNumberFormat } from '@erp/shared';

/**
 * Lo puro del PDF de cierre de caja de integrospos (renderCierreFila de PDFexport, con los datos de
 * obtenerDatosCierreApertura, downloadPdfFilaDB y downloadPdfFilaAgrupadoDB de CierresApi): los
 * datos de una sesión, los totales del «Resumen de cierre», el cuadre esperado por medio, la validez
 * del documento, lo que el POS reportó sin sincronizar y la unión de las sesiones de un día.
 * Montos como texto decimal exacto.
 */

/** Factura o nota de una tabla de documentos. */
export interface DocumentoCierre {
  ref: string;
  /** 'd/m/Y' o null. */
  fecha: string | null;
  total: string;
  metodo: string;
}

/** Entrada (tipo 1) o salida (tipo 2) de caja registrada en el ERP. */
export interface MovimientoCierre {
  entrada: boolean;
  monto: string;
  /** 'd/m/Y H:i' o null. */
  fecha: string | null;
  descripcion: string;
  metodo: string;
}

/** Factura que el POS reportó sin sincronizar. */
export interface FacturaPendiente {
  fecha: string | null;
  ref: string | null;
  tipo: string;
  metodo: string | null;
  valor: string;
}

export interface NotaPendiente {
  fecha: string | null;
  ref: string | null;
  valor: string;
}

export interface MovimientoPendiente {
  entrada: boolean;
  fecha: string | null;
  descripcion: string;
  monto: string;
}

export interface PendientesPos {
  facturas: FacturaPendiente[];
  notas: NotaPendiente[];
  movimientos: MovimientoPendiente[];
}

/** Fila de los resúmenes por producto externo o categoría. */
export interface FilaResumenCierre {
  etiqueta: string;
  cantidadVendida: string;
  valorVendido: string;
  cantidadDevuelta: string;
  valorDevuelto: string;
  neto: string;
}

export interface ResumenesCierre {
  externos: FilaResumenCierre[];
  categorias: FilaResumenCierre[];
}

export interface ImpuestoCierre {
  tasa: string;
  base: string;
  valor: string;
}

/** Todo lo que pinta el PDF de una sesión (o de las sesiones unidas de un día). */
export interface DatosCierrePdf {
  usuario: string;
  /** 'Y-m-d H:i:s'. */
  fechaApertura: string;
  fechaCierre: string | null;
  dispositivoApertura: string;
  dispositivoCierre: string;
  almacen: string | null;
  sucursal: string | null;
  turno: string | null;
  base: string;
  /** totalVentas del informe (el calculado si la caja está abierta). */
  totalVentas: string;
  /** Ventas por medio, en el orden del informe. */
  metodos: Array<[string, string]>;
  entradas: string;
  salidas: string;
  facturasPos: DocumentoCierre[];
  facturasElec: DocumentoCierre[];
  facturasBorrador: DocumentoCierre[];
  devoluciones: DocumentoCierre[];
  totalPos: string;
  totalElec: string;
  totalBorrador: string;
  /** Notas crédito en positivo. */
  totalDev: string;
  /** monto_contado_cajero, o null. */
  contado: string | null;
  /** Cuadre por medio (nombre de la cuenta → valor), o null sin cuadre. */
  cuadre: Array<[string, string]> | null;
  cuadreCerrado: boolean;
  /** Validez: caja abierta, sin cuadre, cuadre sin cerrar. */
  cajaAbierta: boolean;
  sinCuadre: boolean;
  cuadreSinCerrar: boolean;
  impuestos: ImpuestoCierre[];
  resumenes: ResumenesCierre;
  movimientos: MovimientoCierre[];
  pendientes: PendientesPos;
  observacion: string;
}

const D = (v: string) => Decimal.desdeTexto(v);
const suma = (xs: Decimal[]) => xs.reduce((a, b) => a.sumar(b), Decimal.CERO);
const positivo = (d: Decimal) => d.mayorQue(Decimal.CERO);
const negativo = (d: Decimal) => Decimal.CERO.mayorQue(d);

/** '$' . number_format($v, 0, ',', '.') */
export function fmt(v: Decimal | string): string {
  const d = typeof v === 'string' ? D(v) : v;
  return `$${phpNumberFormat(d.redondear(0).aNumero(), 0, ',', '.')}`;
}
/** '-$' . number_format($v, 0, ',', '.') */
export const fmtNeg = (v: Decimal | string) => `-${fmt(v)}`;
/** '+$1.000' / '-$1.000' */
export function fmtSigno(d: Decimal): string {
  return `${negativo(d) ? '-' : '+'}${fmt(d.absoluto())}`;
}

/** stripos($k, 'efec') */
const esEfectivo = (k: string) => k.toLowerCase().includes('efec');

export type Color = 'verde' | 'rojo' | 'gris' | null;

/** Un medio de pago de la sección ENTRADAS. */
export interface FilaMetodo {
  metodo: string;
  /** Lo vendido con el medio ('—' si nada). */
  valor: string;
  /** Lo contado en el cuadre ('—' si el medio no está). */
  cuadre: string;
  /** Diferencia con lo esperado ('✓' si cuadra; vacío sin cuadre). */
  diferencia: string;
  colorDiferencia: Color;
}

/** Totales del «Resumen de cierre» (BASE + VENTAS + ENTRADAS − SALIDAS − NOTAS = SISTEMA). */
export interface ResumenCierrePdf {
  base: Decimal;
  metodos: FilaMetodo[];
  entradasCaja: Decimal;
  totalEntradas: Decimal;
  notas: Decimal;
  salidasCaja: Decimal;
  totalSalidas: Decimal;
  sistema: Decimal;
  /** Lo que el POS reportó sin sincronizar (ventas + entradas − salidas − notas). */
  sistemaNoSincronizado: Decimal;
  contado: Decimal | null;
  diferencia: Decimal | null;
  /** Columna CUADRE: se pinta si hay cuadre o falta. */
  columnaCuadre: boolean;
  hayCuadre: boolean;
  totalCuadre: Decimal;
  /** total del cuadre − sistema. */
  diferenciaCuadre: Decimal;
  /** [texto del aviso, texto de la marca de agua] de cada motivo por el que no es válido. */
  motivos: Array<[string, string]>;
}

export function resumenCierre(d: DatosCierrePdf): ResumenCierrePdf {
  const pend = totalesPendientes(d.pendientes);
  const base = D(d.base);
  const entradasCaja = D(d.entradas).sumar(pend.entradas);
  const salidasCaja = D(d.salidas).sumar(pend.salidas);
  const ventas = suma(d.metodos.map(([, v]) => D(v)));
  const notas = D(d.totalDev).sumar(pend.notas);
  const sistema = base.sumar(ventas).sumar(entradasCaja).restar(salidasCaja).restar(notas);
  const contado = d.contado === null ? null : D(d.contado);
  const cuadre =
    d.cuadre && d.cuadre.length > 0 ? new Map(d.cuadre.map(([k, v]) => [k, D(v)])) : null;
  const hayCuadre = cuadre !== null;
  const columnaCuadre = hayCuadre || d.sinCuadre;
  const totalCuadre = cuadre ? suma([...cuadre.values()]) : Decimal.CERO;

  // Esperado por medio, como el modal del cuadre: sus ventas ± entradas/salidas pagadas con él;
  // el efectivo = SISTEMA − los demás medios (absorbe base, notas y movimientos sin medio).
  const ventasPor = new Map<string, Decimal>();
  for (const [k, v] of d.metodos) ventasPor.set(k, (ventasPor.get(k) ?? Decimal.CERO).sumar(D(v)));
  const esperado = new Map(ventasPor);
  for (const m of d.movimientos) {
    if (m.metodo !== '' && esperado.has(m.metodo)) {
      const v = D(m.monto);
      esperado.set(m.metodo, esperado.get(m.metodo)!.sumar(m.entrada ? v : Decimal.CERO.restar(v)));
    }
  }
  const efectivo = [...new Set([...esperado.keys(), ...(cuadre?.keys() ?? [])])].find(esEfectivo);
  if (efectivo !== undefined) {
    const otros = suma([...esperado].filter(([k]) => !esEfectivo(k)).map(([, v]) => v));
    esperado.set(efectivo, sistema.restar(otros));
  }

  const metodos: FilaMetodo[] = [];
  for (const m of new Set([...ventasPor.keys(), ...(cuadre?.keys() ?? [])])) {
    const valor = ventasPor.get(m) ?? Decimal.CERO;
    const contadoMedio = cuadre?.get(m) ?? null;
    if (!positivo(valor) && contadoMedio === null) continue;
    let diferencia = '';
    let colorDiferencia: Color = null;
    if (contadoMedio !== null) {
      const dif = contadoMedio.restar(esperado.get(m) ?? Decimal.CERO);
      if (Decimal.desdeTexto('0.01').mayorQue(dif.absoluto())) {
        diferencia = '✓';
        colorDiferencia = 'verde';
      } else {
        diferencia = fmtSigno(dif);
        colorDiferencia = positivo(dif) ? 'verde' : 'rojo';
      }
    }
    metodos.push({
      metodo: m,
      valor: positivo(valor) ? fmt(valor) : '—',
      cuadre: contadoMedio !== null ? fmt(contadoMedio) : '—',
      diferencia,
      colorDiferencia,
    });
  }

  const motivos: Array<[string, string]> = [];
  if (d.cajaAbierta) motivos.push(['la caja está abierta', 'CAJA ABIERTA']);
  if (d.sinCuadre) motivos.push(['no se ha realizado el cuadre de caja', 'SIN CUADRE DE CAJA']);
  else if (d.cuadreSinCerrar)
    motivos.push(['el cuadre de caja no se ha cerrado', 'CUADRE SIN CERRAR']);

  return {
    base,
    metodos,
    entradasCaja,
    totalEntradas: base.sumar(ventas).sumar(entradasCaja),
    notas,
    salidasCaja,
    totalSalidas: notas.sumar(salidasCaja),
    sistema,
    sistemaNoSincronizado: pend.ventas.sumar(pend.entradas).restar(pend.salidas).restar(pend.notas),
    contado,
    diferencia: contado === null ? null : contado.restar(sistema),
    columnaCuadre,
    hayCuadre,
    totalCuadre,
    diferenciaCuadre: totalCuadre.restar(sistema),
    motivos,
  };
}

/** Color de una diferencia: rojo si falta, verde si sobra, gris si cuadra o no hay. */
export function colorDiferencia(d: Decimal | null): Color {
  if (d === null || Decimal.desdeTexto('0.01').mayorQue(d.absoluto())) return 'gris';
  return negativo(d) ? 'rojo' : 'verde';
}

function totalesPendientes(p: PendientesPos) {
  const abs = (v: string) => D(v).absoluto();
  return {
    ventas: suma(p.facturas.map((f) => abs(f.valor))),
    notas: suma(p.notas.map((n) => abs(n.valor))),
    entradas: suma(p.movimientos.filter((m) => m.entrada).map((m) => abs(m.monto))),
    salidas: suma(p.movimientos.filter((m) => !m.entrada).map((m) => abs(m.monto))),
  };
}

/** Las facturas pendientes en el orden de integros: POS, electrónicas y luego las demás. */
export function facturasPendientesOrdenadas(p: PendientesPos): FacturaPendiente[] {
  const grupo = (t: string) => {
    const u = t.toUpperCase();
    if (u === 'POS') return 0;
    return ['ELE', 'ELEC', 'ELECTRONICA'].includes(u) ? 1 : 2;
  };
  return [0, 1, 2].flatMap((g) => p.facturas.filter((f) => grupo(f.tipo) === g));
}

/** Etiqueta de una tasa: 'IVA 19%', 'IVA 5.5%' o 'EXENTO'. */
export function etiquetaImpuesto(tasa: string): string {
  const t = D(tasa);
  if (!positivo(t)) return 'EXENTO';
  return `IVA ${t.redondear(2).toString()}%`;
}

/** Texto de la franja de fechas (badge): mismo día, días distintos o caja en curso. */
export function franjaFechas(apertura: string, cierre: string | null): string {
  const dmy = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
  const hora = (f: string) => f.slice(11, 16);
  if (!cierre) return `${dmy(apertura)}  ${hora(apertura)} → en curso`;
  if (apertura.slice(0, 10) === cierre.slice(0, 10)) {
    return `${dmy(apertura)}  ${hora(apertura)} → ${hora(cierre)}`;
  }
  return `${dmy(apertura)} ${hora(apertura)} → ${dmy(cierre)} ${hora(cierre)}`;
}

/** Observaciones: JSON [{obs, fecha, deviceid}] (una por línea) o texto plano. */
export function textoObservacion(observacion: string): string {
  const o = observacion.trim();
  if (o === '') return '';
  try {
    const v = JSON.parse(o) as unknown;
    if (Array.isArray(v) || (v !== null && typeof v === 'object')) {
      const obs = (e: unknown): string => {
        const x = e && typeof e === 'object' ? (e as { obs?: unknown }).obs : undefined;
        if (typeof x === 'string') return x.trim();
        return typeof x === 'number' ? `${x}` : '';
      };
      return Object.values(v as Record<string, unknown>)
        .map(obs)
        .filter((x) => x !== '')
        .join('\n');
    }
  } catch {
    // texto plano
  }
  return o;
}

// ── Lo que reportó el POS (columna datos) ───────────────────────────────────────────────────

const campo = (m: PhpJson, k: string): PhpJson | undefined =>
  m instanceof Map ? m.get(k) : undefined;
const textoJson = (v: PhpJson | undefined): string | null => {
  if (v === undefined || v === null || v === false) return null;
  if (v === true) return '1';
  if (v instanceof PhpDecimal) return String(v.valor);
  if (v instanceof Map) return 'Array';
  return String(v);
};
const listaJson = (v: PhpJson | undefined): PhpJson[] =>
  v instanceof Map ? [...v.values()].filter((x) => x instanceof Map) : [];
const decimalJson = (v: PhpJson | undefined) =>
  Decimal.desdeValorPhp(v ?? 0)
    .absoluto()
    .toString();
const sinSincronizar = (m: PhpJson) => phpEntero(textoJson(campo(m, 'sincronizado')) ?? 0) === 0;

/** Lo pendiente según el POS (sincronizado = 0), antes de buscarlo en el ERP. */
export interface ReportePos {
  facturas: Array<FacturaPendiente & { refLocal: string }>;
  notas: Array<NotaPendiente & { refLocal: string }>;
  movimientos: MovimientoPendiente[];
}

export function reportePos(datos: PhpJson): ReportePos {
  const r: ReportePos = { facturas: [], notas: [], movimientos: [] };
  if (!(datos instanceof Map)) return r;
  for (const f of listaJson(campo(datos, 'facturas'))) {
    if (!sinSincronizar(f)) continue;
    r.facturas.push({
      refLocal: textoJson(campo(f, 'ref')) ?? '',
      fecha: textoJson(campo(f, 'fecha')),
      ref: textoJson(campo(f, 'ref')),
      tipo: textoJson(campo(f, 'tipo')) ?? 'BOR',
      metodo: textoJson(campo(f, 'metodo')),
      valor: decimalJson(campo(f, 'valor')),
    });
  }
  for (const n of listaJson(campo(datos, 'notas'))) {
    if (!sinSincronizar(n)) continue;
    r.notas.push({
      refLocal: textoJson(campo(n, 'ref')) ?? '',
      fecha: textoJson(campo(n, 'fecha')),
      ref: textoJson(campo(n, 'ref')),
      valor: decimalJson(campo(n, 'valor')),
    });
  }
  for (const m of listaJson(campo(datos, 'entradasalida'))) {
    if (!sinSincronizar(m)) continue;
    r.movimientos.push({
      entrada: textoJson(campo(m, 'tipo')) === 'entrada',
      fecha: textoJson(campo(m, 'fecha')),
      descripcion: textoJson(campo(m, 'descripcion')) ?? '',
      monto: decimalJson(campo(m, 'monto')),
    });
  }
  return r;
}

/**
 * Lo que de verdad falta en el ERP (como _procesarDatosParaPDF de integros). Corrige integros: el
 * PDF «DB» pintaba como pendiente todo lo que el POS marcó sin sincronizar al cerrar, aunque ya
 * hubiera llegado, y lo sumaba otra vez al sistema. Una factura llegó si hay una con su ref_local;
 * una nota, si hay una nota crédito con su ref_local; un movimiento, si la sesión tiene uno del
 * mismo tipo, monto (redondeado) y descripción.
 */
export function pendientesVerificados(
  r: ReportePos,
  enErp: Array<{ refLocal: string; tipo: number }>,
  movimientos: MovimientoCierre[],
): PendientesPos {
  const facturas = new Set(enErp.map((f) => f.refLocal));
  const notas = new Set(enErp.filter((f) => f.tipo === 2).map((f) => f.refLocal));
  const clave = (entrada: boolean, monto: string, desc: string) =>
    `${entrada ? 'entrada' : 'salida'}_${D(monto).absoluto().redondear(0).toString()}_${desc.toLowerCase().trim()}`;
  const enCaja = new Set(movimientos.map((m) => clave(m.entrada, m.monto, m.descripcion)));
  return {
    facturas: r.facturas
      .filter((f) => !facturas.has(f.refLocal))
      .map(({ refLocal: _r, ...f }) => f),
    notas: r.notas.filter((n) => !notas.has(n.refLocal)).map(({ refLocal: _r, ...n }) => n),
    movimientos: r.movimientos.filter((m) => !enCaja.has(clave(m.entrada, m.monto, m.descripcion))),
  };
}

// ── Resúmenes por producto externo y categoría ─────────────────────────────────────────────

export interface VentaProducto {
  producto: number;
  devolucion: boolean;
  cantidad: string;
  valor: string;
}

/**
 * _calcularResumenesCierre: «externos» una fila por producto marcado; «categorías» lo vendido sin
 * los externos, por categoría principal (null: sección apagada). Ordenadas por valor vendido.
 */
export function resumenesCierre(
  ventas: VentaProducto[],
  externos: Map<number, string>,
  categoriaDe: Map<number, string> | null,
): ResumenesCierre {
  type Acum = { cv: Decimal; vv: Decimal; cd: Decimal; vd: Decimal };
  const porProducto = new Map<number, Acum>();
  for (const v of ventas) {
    const a = porProducto.get(v.producto) ?? {
      cv: Decimal.CERO,
      vv: Decimal.CERO,
      cd: Decimal.CERO,
      vd: Decimal.CERO,
    };
    const c = D(v.cantidad).absoluto();
    const val = D(v.valor).absoluto();
    if (v.devolucion) {
      a.cd = a.cd.sumar(c);
      a.vd = a.vd.sumar(val);
    } else {
      a.cv = a.cv.sumar(c);
      a.vv = a.vv.sumar(val);
    }
    porProducto.set(v.producto, a);
  }
  const agrupar = (etiquetas: Array<[number, string]>, porClaveProducto: boolean) => {
    const grupos = new Map<string, { etiqueta: string } & Acum>();
    for (const [p, etiqueta] of etiquetas) {
      const a = porProducto.get(p);
      if (!a) continue;
      const clave = porClaveProducto ? `p${p}` : `e${etiqueta}`;
      const g = grupos.get(clave) ?? {
        etiqueta,
        cv: Decimal.CERO,
        vv: Decimal.CERO,
        cd: Decimal.CERO,
        vd: Decimal.CERO,
      };
      g.cv = g.cv.sumar(a.cv);
      g.vv = g.vv.sumar(a.vv);
      g.cd = g.cd.sumar(a.cd);
      g.vd = g.vd.sumar(a.vd);
      grupos.set(clave, g);
    }
    return [...grupos.values()]
      .map((g, i) => ({ g, i }))
      .sort((a, b) => (b.g.vv.mayorQue(a.g.vv) ? 1 : a.g.vv.mayorQue(b.g.vv) ? -1 : a.i - b.i))
      .map(({ g }) => ({
        etiqueta: g.etiqueta,
        cantidadVendida: g.cv.toString(),
        valorVendido: g.vv.toString(),
        cantidadDevuelta: g.cd.toString(),
        valorDevuelto: g.vd.toString(),
        neto: g.vv.restar(g.vd).toString(),
      }));
  };
  const resultado: ResumenesCierre = {
    externos: agrupar(
      [...externos].filter(([p]) => porProducto.has(p)),
      true,
    ),
    categorias: [],
  };
  if (categoriaDe) {
    const etiquetas: Array<[number, string]> = [...porProducto.keys()]
      .filter((p) => !externos.has(p))
      .map((p) => [p, p === 0 ? 'Sin categoría' : (categoriaDe.get(p) ?? 'Sin categoría')]);
    resultado.categorias = agrupar(etiquetas, false);
  }
  return resultado;
}

// ── PDF del día agrupado ────────────────────────────────────────────────────────────────────

/**
 * Las sesiones de un cajero en un día como una sola (downloadPdfFilaAgrupadoDB modo «agrupado»):
 * suma base, ventas por medio, entradas, salidas y totales, y concatena las tablas.
 *
 * Corrige integros: con una caja abierta, sin cuadre o con el cuadre sin cerrar el documento no
 * es válido (integros lo mostraba siempre válido y sin la columna CUADRE); el cuadre suma los de
 * las sesiones; lo contado por el cajero queda vacío si ninguna lo tiene (no «$0»); los impuestos,
 * lo pendiente del POS y las observaciones de todas las sesiones salen (integros los omitía); y
 * si alguna sigue abierta, no hay fecha de cierre.
 */
export function unirSesiones(
  sesiones: DatosCierrePdf[],
  resumenes: ResumenesCierre,
): DatosCierrePdf {
  const primera = sesiones[0];
  const sumarPares = (listas: Array<Array<[string, string]>>) => {
    const m = new Map<string, Decimal>();
    for (const l of listas)
      for (const [k, v] of l) m.set(k, (m.get(k) ?? Decimal.CERO).sumar(D(v)));
    return [...m].map(([k, v]) => [k, v.toString()] as [string, string]);
  };
  const total = (f: (s: DatosCierrePdf) => string) => suma(sesiones.map((s) => D(f(s)))).toString();
  const abierta = sesiones.some((s) => s.cajaAbierta);
  const cerradas = sesiones.filter((s) => s.fechaCierre !== null);
  const ultima = abierta ? null : cerradas[cerradas.length - 1];
  const contados = sesiones.filter((s) => s.contado !== null);
  const conCuadre = sesiones.filter((s) => s.cuadre && s.cuadre.length > 0);
  const impuestos = new Map<string, { tasa: Decimal; base: Decimal; valor: Decimal }>();
  for (const i of sesiones.flatMap((s) => s.impuestos)) {
    const k = D(i.tasa).toString();
    const a = impuestos.get(k) ?? { tasa: D(i.tasa), base: Decimal.CERO, valor: Decimal.CERO };
    a.base = a.base.sumar(D(i.base));
    a.valor = a.valor.sumar(D(i.valor));
    impuestos.set(k, a);
  }
  return {
    usuario: primera.usuario,
    fechaApertura: primera.fechaApertura,
    fechaCierre: ultima?.fechaCierre ?? null,
    dispositivoApertura: primera.dispositivoApertura,
    dispositivoCierre: ultima?.dispositivoCierre ?? '',
    // Integros no los mostraba en el agrupado: una sesión puede ser de otro almacén o turno.
    almacen: null,
    sucursal: null,
    turno: null,
    base: total((s) => s.base),
    totalVentas: total((s) => s.totalVentas),
    metodos: sumarPares(sesiones.map((s) => s.metodos)),
    entradas: total((s) => s.entradas),
    salidas: total((s) => s.salidas),
    facturasPos: sesiones.flatMap((s) => s.facturasPos),
    facturasElec: sesiones.flatMap((s) => s.facturasElec),
    facturasBorrador: sesiones.flatMap((s) => s.facturasBorrador),
    devoluciones: sesiones.flatMap((s) => s.devoluciones),
    totalPos: total((s) => s.totalPos),
    totalElec: total((s) => s.totalElec),
    totalBorrador: total((s) => s.totalBorrador),
    totalDev: total((s) => s.totalDev),
    contado: contados.length === 0 ? null : suma(contados.map((s) => D(s.contado!))).toString(),
    cuadre: conCuadre.length === 0 ? null : sumarPares(conCuadre.map((s) => s.cuadre!)),
    cuadreCerrado: conCuadre.length > 0 && sesiones.every((s) => s.cuadreCerrado),
    cajaAbierta: abierta,
    sinCuadre: sesiones.some((s) => s.sinCuadre),
    cuadreSinCerrar: sesiones.some((s) => s.cuadreSinCerrar),
    impuestos: [...impuestos.values()]
      .sort((a, b) => (b.tasa.mayorQue(a.tasa) ? 1 : a.tasa.mayorQue(b.tasa) ? -1 : 0))
      .map((i) => ({
        tasa: i.tasa.toString(),
        base: i.base.toString(),
        valor: i.valor.toString(),
      })),
    resumenes,
    movimientos: sesiones.flatMap((s) => s.movimientos),
    pendientes: {
      facturas: sesiones.flatMap((s) => s.pendientes.facturas),
      notas: sesiones.flatMap((s) => s.pendientes.notas),
      movimientos: sesiones.flatMap((s) => s.pendientes.movimientos),
    },
    observacion: sesiones
      .map((s) => textoObservacion(s.observacion))
      .filter((o) => o !== '')
      .join('\n'),
  };
}

// ── Informe de cierres de un rango (downloadPdf de CierresApi) ─────────────────────────────────

/**
 * Un bloque del informe comprimido (renderCierreMulti de integros): una sesión, o las de un cajero
 * en un día.
 */
export interface CierreInforme {
  ids: number[];
  usuario: string;
  abierta: boolean;
  base: string;
  /** 'Y-m-d H:i:s'. */
  fechaApertura: string;
  /** null: sin cierre (o, unidas, alguna sigue abierta). */
  fechaCierre: string | null;
  totalVentas: string;
  medios: Array<[string, string]>;
  /** Facturas POS + electrónicas + borrador. */
  ventasBrutas: string;
  /** Notas crédito, en positivo. */
  totalDev: string;
  transacciones: number;
  devoluciones: number;
  impuestos: ImpuestoCierre[];
  resumenes: ResumenesCierre;
}

export function cierreInforme(id: number, d: DatosCierrePdf): CierreInforme {
  return {
    ids: [id],
    usuario: d.usuario,
    abierta: d.cajaAbierta,
    base: d.base,
    fechaApertura: d.fechaApertura,
    fechaCierre: d.fechaCierre,
    totalVentas: d.totalVentas,
    medios: d.metodos.map(([k, v]) => [k, v]),
    ventasBrutas: suma([d.totalPos, d.totalElec, d.totalBorrador].map(D)).toString(),
    totalDev: d.totalDev,
    transacciones: d.facturasPos.length + d.facturasElec.length + d.facturasBorrador.length,
    devoluciones: d.devoluciones.length,
    impuestos: d.impuestos.map((i) => ({ ...i })),
    resumenes: d.resumenes,
  };
}

/** Suma pares [clave, valor] conservando el orden en que aparece cada clave. */
function sumarEnOrden(
  a: Array<[string, string]>,
  b: Array<[string, string]>,
): Array<[string, string]> {
  const m = new Map<string, Decimal>();
  for (const [k, v] of [...a, ...b]) m.set(k, (m.get(k) ?? Decimal.CERO).sumar(D(v)));
  return [...m].map(([k, v]) => [k, v.toString()]);
}

/**
 * Agrupado por cajero y día de apertura (el informe de la lista siempre va agrupado). Como
 * integros: el primero del grupo (el más reciente) pone el orden; se suman ventas, medios,
 * documentos e impuestos (por tasa, en el orden en que aparecen). Corrige integros: la base es la
 * suma de las del día (integros mostraba la de la última sesión), el estado es «Abierto» si alguna
 * sigue abierta (integros miraba solo la última) y entonces no hay hora de cierre. Los resúmenes
 * por producto de un grupo con varias sesiones los recalcula el servicio.
 */
export function agruparPorDia(cierres: CierreInforme[]): CierreInforme[] {
  const grupos = new Map<string, CierreInforme>();
  const mas = (a: string, b: string) => D(a).sumar(D(b)).toString();
  for (const c of cierres) {
    const k = `${c.usuario}||${c.fechaApertura.slice(0, 10)}`;
    const g = grupos.get(k);
    if (!g) {
      grupos.set(k, { ...c, ids: [...c.ids], medios: [...c.medios], impuestos: [...c.impuestos] });
      continue;
    }
    g.ids.push(...c.ids);
    g.abierta ||= c.abierta;
    g.base = mas(g.base, c.base);
    g.totalVentas = mas(g.totalVentas, c.totalVentas);
    g.medios = sumarEnOrden(g.medios, c.medios);
    g.ventasBrutas = mas(g.ventasBrutas, c.ventasBrutas);
    g.totalDev = mas(g.totalDev, c.totalDev);
    g.transacciones += c.transacciones;
    g.devoluciones += c.devoluciones;
    const impuestos = new Map(g.impuestos.map((i) => [D(i.tasa).toString(), { ...i }]));
    for (const i of c.impuestos) {
      const t = D(i.tasa).toString();
      const a = impuestos.get(t);
      if (a) {
        a.base = mas(a.base, i.base);
        a.valor = mas(a.valor, i.valor);
      } else impuestos.set(t, { ...i });
    }
    g.impuestos = [...impuestos.values()];
    g.fechaCierre =
      g.fechaCierre === null || c.fechaCierre === null
        ? null
        : c.fechaCierre > g.fechaCierre
          ? c.fechaCierre
          : g.fechaCierre;
  }
  return [...grupos.values()];
}

export interface FilaResumenGeneral {
  nombre: string;
  sesiones: number;
  total: string;
}

/** _armarResumenGeneral: el consolidado de todas las sesiones del informe. */
export interface ResumenGeneral {
  /** Primer y último día de apertura ('Y-m-d'). */
  desde: string;
  hasta: string;
  totalVentas: string;
  /** Por total, de mayor a menor. */
  porCajero: FilaResumenGeneral[];
  /** Por día ('Y-m-d'), en orden. */
  porDia: FilaResumenGeneral[];
  /** Por valor, de mayor a menor. */
  medios: Array<[string, string]>;
  transacciones: number;
  devoluciones: number;
  ventasBrutas: string;
  totalDev: string;
  /** Por tasa, de mayor a menor. */
  impuestos: ImpuestoCierre[];
  resumenes: ResumenesCierre;
}

const mayorPrimero = (a: string, b: string) => {
  const x = D(a);
  const y = D(b);
  return y.mayorQue(x) ? 1 : x.mayorQue(y) ? -1 : 0;
};

/** Consolidado de las sesiones (una por elemento, sin agrupar) en el orden del informe. */
export function resumenGeneral(
  sesiones: CierreInforme[],
  resumenes: ResumenesCierre,
): ResumenGeneral {
  const porCajero = new Map<string, FilaResumenGeneral>();
  const porDia = new Map<string, FilaResumenGeneral>();
  const sumar = (m: Map<string, FilaResumenGeneral>, k: string, total: string) => {
    const f = m.get(k) ?? { nombre: k, sesiones: 0, total: '0' };
    f.sesiones++;
    f.total = D(f.total).sumar(D(total)).toString();
    m.set(k, f);
  };
  let desde = '';
  let hasta = '';
  let medios: Array<[string, string]> = [];
  const impuestos: ImpuestoCierre[][] = [];
  for (const s of sesiones) {
    const dia = s.fechaApertura.slice(0, 10);
    if (dia !== '') {
      if (desde === '' || dia < desde) desde = dia;
      if (hasta === '' || dia > hasta) hasta = dia;
      sumar(porDia, dia, s.totalVentas);
    }
    sumar(porCajero, s.usuario.trim() || '—', s.totalVentas);
    medios = sumarEnOrden(medios, s.medios);
    impuestos.push(s.impuestos);
  }
  const tasas = new Map<string, ImpuestoCierre>();
  for (const i of impuestos.flat()) {
    const t = D(i.tasa).toString();
    const a = tasas.get(t) ?? { tasa: t, base: '0', valor: '0' };
    a.base = D(a.base).sumar(D(i.base)).toString();
    a.valor = D(a.valor).sumar(D(i.valor)).toString();
    tasas.set(t, a);
  }
  return {
    desde,
    hasta,
    totalVentas: suma(sesiones.map((s) => D(s.totalVentas))).toString(),
    porCajero: [...porCajero.values()].sort((a, b) => mayorPrimero(a.total, b.total)),
    porDia: [...porDia.values()].sort((a, b) =>
      a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0,
    ),
    medios: medios.sort((a, b) => mayorPrimero(a[1], b[1])),
    transacciones: sesiones.reduce((n, s) => n + s.transacciones, 0),
    devoluciones: sesiones.reduce((n, s) => n + s.devoluciones, 0),
    ventasBrutas: suma(sesiones.map((s) => D(s.ventasBrutas))).toString(),
    totalDev: suma(sesiones.map((s) => D(s.totalDev))).toString(),
    impuestos: [...tasas.values()].sort((a, b) => mayorPrimero(a.tasa, b.tasa)),
    resumenes,
  };
}

/** 'Y-m-d' → 'd/m/Y'. */
export const diaCorto = (ymd: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(ymd)
    ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`
    : ymd;
