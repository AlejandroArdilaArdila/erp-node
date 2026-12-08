import { Decimal } from '@erp/shared';

/** Estado de la apertura (integrospos_terminal_aperturacierre.estado). */
export const ESTADO_ABIERTA = 1;

/** Una sesión de caja como sale de la base (montos como texto decimal). */
export interface SesionCajaBase {
  id: number;
  idUsuario: number;
  usuario: string;
  refLocal: string;
  idAlmacen: number | null;
  almacen: string | null;
  sucursal: string | null;
  turno: string | null;
  base: string;
  fechaApertura: string;
  fechaCierre: string | null;
  dispositivoApertura: string;
  dispositivoCierre: string;
  estado: number;
  contadoCajero: string | null;
  efectivoEntregado: string | null;
  /** Texto de la columna JSON observacion. */
  observacion: string | null;
  cuadreCerrado: boolean;
}

/** Ventas, notas y movimientos de una apertura. */
export interface MovimientosSesion {
  ventas: Decimal;
  notasCredito: Decimal;
  entradas: Decimal;
  salidas: Decimal;
  /** Medio de pago → valor, en el orden en que aparecen. */
  medios: Map<string, Decimal>;
  /** Facturas con el medio de pago editado después de la venta (evento AC_MP_EDIT). */
  mediosEditados: number;
}

export interface MedioPago {
  medio: string;
  valor: string;
}

export interface Observacion {
  fecha: string;
  dispositivo: string;
  texto: string;
}

/** Totales comunes a la sesión y al día. Montos como texto con 2 decimales. */
export interface TotalesCaja {
  base: string;
  ventas: string;
  medios: MedioPago[];
  totalMedios: string;
  mediosEditados: number;
  entradas: string;
  salidas: string;
  notasCredito: string;
  /** base + ventas (por medios, o el total de las facturas) + entradas − salidas − notas. */
  totalCaja: string;
  contadoCajero: string | null;
  /** contado − total de la caja (sin conteo, null). */
  diferencia: string | null;
  efectivoEntregado: string | null;
}

export interface SesionCaja extends TotalesCaja {
  id: number;
  idUsuario: number;
  usuario: string;
  fecha: string;
  refLocal: string;
  almacen: string | null;
  sucursal: string | null;
  turno: string | null;
  fechaApertura: string;
  fechaCierre: string | null;
  dispositivoApertura: string;
  dispositivoCierre: string;
  estado: number;
  estadoTexto: string;
  observaciones: Observacion[];
  /** El cuadre de caja está cerrado (no se edita hasta reabrirlo). */
  cuadreCerrado: boolean;
}

/** Cajero y día (la fila agrupada de cierres.php). */
export interface DiaCaja extends TotalesCaja {
  clave: string;
  idUsuario: number;
  usuario: string;
  fecha: string;
  sesiones: number;
  refsLocales: string;
  almacenes: string;
  sucursales: string;
  fechaApertura: string;
  fechaCierre: string | null;
  estado: number;
  estadoTexto: string;
  /** Errores de sincronización del POS pendientes de ese cajero ese día. */
  syncPendientes: number;
  idsSesiones: number[];
}

export const movimientosVacios = (): MovimientosSesion => ({
  ventas: Decimal.CERO,
  notasCredito: Decimal.CERO,
  entradas: Decimal.CERO,
  salidas: Decimal.CERO,
  medios: new Map(),
  mediosEditados: 0,
});

const dos = (d: Decimal) => d.redondear(2).toString();
const dec = (t: string | null) => (t === null || t === '' ? Decimal.CERO : Decimal.desdeTexto(t));

/**
 * Suma un metodoPago de la factura (JSON [{idMetodo, valor}]) a los medios, con el nombre de la
 * cuenta. Lo que no es una lista de pagos se ignora (integros: igual).
 */
export function sumarMetodoPago(
  medios: Map<string, Decimal>,
  json: string | null,
  cuentas: Map<number, string>,
): void {
  if (!json) return;
  let pagos: unknown;
  try {
    pagos = JSON.parse(json);
  } catch {
    return;
  }
  if (!Array.isArray(pagos)) return;
  for (const p of pagos as unknown[]) {
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    const m = o.idMetodo;
    // (int) de PHP: número truncado o el entero al inicio del texto.
    const id =
      typeof m === 'number'
        ? Math.trunc(m)
        : typeof m === 'string'
          ? Number.parseInt(m, 10) || 0
          : 0;
    const nombre = cuentas.get(id) ?? `ID ${id}`;
    const valor = Decimal.desdeValorPhp(o.valor ?? 0);
    medios.set(nombre, (medios.get(nombre) ?? Decimal.CERO).sumar(valor));
  }
}

/** observacion (JSON [{obs, fecha, deviceid}]) → lista; texto suelto como una observación. */
export function observaciones(json: string | null): Observacion[] {
  if (!json) return [];
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return [{ fecha: '', dispositivo: '', texto: json }];
  }
  if (!Array.isArray(v)) return [];
  return (v as unknown[])
    .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
    .map((o) => ({
      fecha: typeof o.fecha === 'string' ? o.fecha : '',
      dispositivo: typeof o.deviceid === 'string' ? o.deviceid : '',
      texto: typeof o.obs === 'string' ? o.obs : '',
    }));
}

/** Total de la caja y diferencia con lo contado (columna «Total caja» de cierres.php). */
function totales(
  base: Decimal,
  m: MovimientosSesion,
  contado: Decimal | null,
  efectivoEntregado: string | null,
): TotalesCaja {
  const medios: MedioPago[] = [];
  let totalMedios = Decimal.CERO;
  for (const [medio, valor] of m.medios) {
    if (valor.toString() === '0') continue;
    medios.push({ medio, valor: dos(valor) });
    totalMedios = totalMedios.sumar(valor);
  }
  // Como integros: las ventas de la caja son las de los medios de pago; sin medios, el total
  // de las facturas.
  const ventasCaja = totalMedios.toString() !== '0' ? totalMedios : m.ventas;
  const totalCaja = base
    .sumar(ventasCaja)
    .sumar(m.entradas)
    .restar(m.salidas)
    .restar(m.notasCredito);
  return {
    base: dos(base),
    ventas: dos(m.ventas),
    medios,
    totalMedios: dos(totalMedios),
    mediosEditados: m.mediosEditados,
    entradas: dos(m.entradas),
    salidas: dos(m.salidas),
    notasCredito: dos(m.notasCredito),
    totalCaja: dos(totalCaja),
    contadoCajero: contado === null ? null : dos(contado),
    diferencia: contado === null ? null : dos(contado.restar(totalCaja)),
    efectivoEntregado,
  };
}

export const textoEstado = (estado: number) => (estado === ESTADO_ABIERTA ? 'Abierta' : 'Cerrada');

export function sesionCaja(s: SesionCajaBase, m: MovimientosSesion): SesionCaja {
  return {
    ...totales(
      dec(s.base),
      m,
      s.contadoCajero === null ? null : dec(s.contadoCajero),
      s.efectivoEntregado === null ? null : dos(dec(s.efectivoEntregado)),
    ),
    id: s.id,
    idUsuario: s.idUsuario,
    usuario: s.usuario,
    fecha: s.fechaApertura.slice(0, 10),
    refLocal: s.refLocal,
    almacen: s.almacen,
    sucursal: s.sucursal,
    turno: s.turno,
    fechaApertura: s.fechaApertura,
    fechaCierre: s.fechaCierre,
    dispositivoApertura: s.dispositivoApertura,
    dispositivoCierre: s.dispositivoCierre,
    estado: s.estado,
    estadoTexto: textoEstado(s.estado),
    observaciones: observaciones(s.observacion),
    cuadreCerrado: s.cuadreCerrado,
  };
}

const unicos = (v: Array<string | null>) =>
  [...new Set(v.filter((x): x is string => !!x))].sort().join(' / ');

/**
 * Agrupa las sesiones por cajero y día de apertura (modo agrupado de getCierres).
 *
 * Corrige integros: el día quedaba «Cerrado» con una sesión abierta (MAX(estado)); aquí está
 * abierto mientras alguna sesión lo esté, y sin fecha de cierre.
 */
export function agruparPorDia(
  sesiones: Array<{ base: SesionCajaBase; mov: MovimientosSesion }>,
  syncPendientes: (idUsuario: number, fecha: string) => number,
): DiaCaja[] {
  const grupos = new Map<string, Array<{ base: SesionCajaBase; mov: MovimientosSesion }>>();
  for (const s of sesiones) {
    const clave = `${s.base.idUsuario}_${s.base.fechaApertura.slice(0, 10)}`;
    const g = grupos.get(clave);
    if (g) g.push(s);
    else grupos.set(clave, [s]);
  }
  const dias: DiaCaja[] = [];
  for (const [clave, g] of grupos) {
    const primero = g[0].base;
    const fecha = primero.fechaApertura.slice(0, 10);
    const mov = movimientosVacios();
    let base = Decimal.CERO;
    let contado: Decimal | null = null;
    let entregado: Decimal | null = null;
    for (const { base: s, mov: m } of g) {
      base = base.sumar(dec(s.base));
      mov.ventas = mov.ventas.sumar(m.ventas);
      mov.notasCredito = mov.notasCredito.sumar(m.notasCredito);
      mov.entradas = mov.entradas.sumar(m.entradas);
      mov.salidas = mov.salidas.sumar(m.salidas);
      mov.mediosEditados += m.mediosEditados;
      for (const [k, v] of m.medios)
        mov.medios.set(k, (mov.medios.get(k) ?? Decimal.CERO).sumar(v));
      if (s.contadoCajero !== null) contado = (contado ?? Decimal.CERO).sumar(dec(s.contadoCajero));
      if (s.efectivoEntregado !== null) {
        entregado = (entregado ?? Decimal.CERO).sumar(dec(s.efectivoEntregado));
      }
    }
    const abierta = g.some((s) => s.base.estado === ESTADO_ABIERTA);
    const aperturas = g.map((s) => s.base.fechaApertura).sort();
    const cierres = g
      .map((s) => s.base.fechaCierre)
      .filter((c): c is string => !!c)
      .sort();
    const estado = abierta ? ESTADO_ABIERTA : Math.max(...g.map((s) => s.base.estado));
    dias.push({
      ...totales(base, mov, contado, entregado === null ? null : dos(entregado)),
      clave,
      idUsuario: primero.idUsuario,
      usuario: primero.usuario,
      fecha,
      sesiones: g.length,
      refsLocales: unicos(g.map((s) => s.base.refLocal)),
      almacenes: unicos(g.map((s) => s.base.almacen)),
      sucursales: unicos(g.map((s) => s.base.sucursal)),
      fechaApertura: aperturas[0],
      fechaCierre: abierta ? null : (cierres.at(-1) ?? null),
      estado,
      estadoTexto: textoEstado(estado),
      syncPendientes: syncPendientes(primero.idUsuario, fecha),
      idsSesiones: g.map((s) => s.base.id).sort((a, b) => b - a),
    });
  }
  return dias.sort((a, b) =>
    a.fechaApertura === b.fechaApertura
      ? a.usuario.localeCompare(b.usuario)
      : a.fechaApertura < b.fechaApertura
        ? 1
        : -1,
  );
}
