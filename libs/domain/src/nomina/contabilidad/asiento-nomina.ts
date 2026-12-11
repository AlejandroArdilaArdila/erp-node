import { Decimal } from '@erp/shared';

/**
 * Asiento contable de una liquidación de nómina (NominaContable::procesar de
 * custom/nomina/services/NominaContable.service.php): primero valida la configuración contable de
 * cada empleado (rol, conceptos, entidades de seguridad social y sus terceros, cuentas de
 * incapacidad, deducciones y bonos con cuenta propia, vacaciones pagadas por anticipado) y, si todo
 * está bien, arma los débitos y créditos de cada empleado. Función pura: los datos y los saldos de
 * provisión los trae el servicio.
 */

/**
 * Devengos de llx_devengos_nomina que suman al total devengado (calcTotalEarned de nomina2.js).
 * Cada uno va al gasto con la cuenta débito de su concepto por rol; sin ella el asiento quedaría
 * descuadrado por ese valor. columna → [código del concepto, etiqueta] (DEVENGOS_CONCEPTO).
 */
export const DEVENGOS_CONCEPTO = {
  auxilios_s: ['auxilios_salariales', 'Auxilios salariales'],
  auxilios_ns: ['auxilios_no_salariales', 'Auxilios no salariales'],
  dotacion: ['dotacion', 'Dotación'],
  apoyo_sostenimiento: ['apoyo_sostenimiento', 'Apoyo de sostenimiento'],
  teletrabajo: ['teletrabajo', 'Auxilio de teletrabajo'],
  bonificacion: ['bonificaciones', 'Bonificaciones'],
  indemnizacion: ['indemnizaciones', 'Indemnizaciones'],
  reintegro: ['reintegros', 'Reintegros'],
  viaticos: ['viaticos_salariales', 'Viáticos salariales'],
  viaticos_ns: ['viaticos_no_salariales', 'Viáticos no salariales'],
  anticipos: ['anticipos_nomina', 'Anticipos de nómina'],
} as const satisfies Record<string, readonly [string, string]>;
export type ColumnaDevengo = keyof typeof DEVENGOS_CONCEPTO;
export const COLUMNAS_DEVENGO = Object.keys(DEVENGOS_CONCEPTO) as ColumnaDevengo[];

/** Cuentas de un concepto de nómina para un rol (c_nomina_config_contable). */
export interface ConceptoRol {
  debito: string | null;
  credito: string | null;
  debito100: string | null;
  credito100: string | null;
  label: string;
  /** D, C o DC. */
  tipo: string;
}

/** Cuentas de una entidad de seguridad social para un rol (c_nomina_config_contable_ss). */
export interface CuentasEntidad {
  debito: string | null;
  credito: string | null;
}

export interface EntidadEmpleado {
  /** Id de la entidad en c_nomina_configuracion_seguridad_social (lo que tiene el empleado). */
  idConfig: number | null;
  /** Tercero relacionado a la entidad (llx_societe). */
  idTercero: number | null;
  nombre: string | null;
  code: string | null;
}

export interface LineaConCuenta {
  label: string;
  cuenta: string;
  valor: Decimal;
}

export interface LibranzaPagada {
  label: string;
  idTercero: number | null;
  valor: Decimal;
}

/** Provisiones de la fila (provisionFila). */
export interface ProvisionesFila {
  cesantias: Decimal;
  intereses: Decimal;
  prima: Decimal;
  vacaciones: Decimal;
  pensionPatronal: Decimal;
  caja: Decimal;
}

export interface FilaContable {
  idUsuario: number;
  nombre: string;
  /** ref de la fila del empleado (LIQ…): es el doc_ref de sus movimientos. */
  ref: string;
  idRol: number | null;
  idCentroCosto: number | null;
  pensionado: boolean;
  eps: EntidadEmpleado;
  arl: EntidadEmpleado;
  afp: EntidadEmpleado;
  caja: EntidadEmpleado;
  cesantias: EntidadEmpleado;
  /** Columnas de llx_nomina_liquidador (y deducciones_nomina) como Decimal. */
  salarioDevengado: Decimal;
  horasExtras: Decimal;
  auxilioTransporte: Decimal;
  bono: Decimal;
  bonoOcasional: Decimal;
  incapacidadEps: Decimal;
  incapacidadArl: Decimal;
  incapacidad100: Decimal;
  /** Días 1-2 de la incapacidad común a cargo de la empresa (sueldo_incapacidad_empresa). */
  incapacidadEmpresa: Decimal;
  /** Devengos de llx_devengos_nomina (la última fila de la liquidación), por columna. */
  devengos: Partial<Record<ColumnaDevengo, Decimal>>;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  retencionIca: Decimal;
  totalDeducido: Decimal;
  totalNeto: Decimal;
  aporteArl: Decimal;
  anticipos: Decimal;
  sancionPublica: Decimal;
  sancionPrivada: Decimal;
  valorVacacionesPeriodo: Decimal;
  valorLicenciaPeriodo: Decimal;
  valorPrimaPeriodo: Decimal;
  interesesCesantias: Decimal;
  provisiones: ProvisionesFila;
  deduccionesConCuenta: LineaConCuenta[];
  libranzas: LibranzaPagada[];
  bonosConCuenta: LineaConCuenta[];
  /** Vacaciones de esta fila ya pagadas por anticipado (cruceConAnticipo). */
  vacacionesDobles: string[];
  /** Saldos de provisión del empleado (créditos − débitos, al peso), si aplican. */
  saldoPrima: number;
  saldoVacaciones: number;
  saldoIntereses: number;
}

export interface DatosAsientoNomina {
  roles: Map<number, string>;
  conceptos: Map<number, Map<string, ConceptoRol>>;
  entidades: Map<number, Map<number, CuentasEntidad>>;
  /** Plan de cuentas: código → nombre. */
  cuentas: Map<string, string>;
  filas: FilaContable[];
}

export interface ErrorAsiento {
  id_empleado: number;
  empleado: string;
  tipo: string;
  entidad: string;
  detalle: string;
  solucion: string;
  tab_config?: number;
}

export interface MovimientoNomina {
  idUsuario: number;
  ref: string;
  idCentroCosto: number | null;
  cuenta: string;
  nombreCuenta: string;
  valor: Decimal;
  naturaleza: 'D' | 'C';
  label: string;
  /** Tercero del movimiento (entidad); null = el empleado. */
  idTercero: number | null;
}

export type ResultadoAsiento =
  { ok: false; errores: ErrorAsiento[] } | { ok: true; movimientos: MovimientoNomina[] };

export const CERO = Decimal.CERO;
export const UNO = Decimal.desdeTexto('1');
export const D = (t: string) => Decimal.desdeTexto(t);
export const max0 = (d: Decimal) => (CERO.mayorQue(d) ? CERO : d);
export const positivo = (d: Decimal) => d.mayorQue(CERO);
/** `(int)` de PHP sobre un decimal: trunca hacia cero. */
export const truncar = (d: Decimal) => D(d.toString().split('.')[0] || '0');
/** number_format($v, 0, ',', '.') */
export const pesos = (d: Decimal) => {
  const n = d.redondear(0).toString().replace('-', '');
  return (CERO.mayorQue(d) ? '-' : '') + n.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};
export const vacio = (c: string | null | undefined) => c === null || c === undefined || c === '';

export const LABEL_ARL_POR_PAGAR = 'ARL por pagar: ';
export const LABEL_PENSION_POR_PAGAR = 'Pensión Pat. por pagar: ';
export const LABEL_CAJA_POR_PAGAR = 'Caja por pagar: ';

/** calcOtrasDed: lo deducido que no es salud, pensión, fondo, retención ni ICA, más anticipos y sanciones. */
export function otrasDeducciones(f: FilaContable): Decimal {
  return max0(
    truncar(f.totalDeducido)
      .restar(truncar(f.salud))
      .restar(truncar(f.pension))
      .restar(truncar(f.fondoSolidaridad))
      .restar(truncar(f.retencion))
      .restar(truncar(f.retencionIca)),
  )
    .sumar(f.anticipos)
    .sumar(f.sancionPublica)
    .sumar(f.sancionPrivada);
}

/** Débitos y créditos del asiento (para la partida doble y el resumen de la simulación). */
export function totalesAsiento(m: readonly MovimientoNomina[]): {
  debito: Decimal;
  credito: Decimal;
  lineas: number;
} {
  let debito = CERO;
  let credito = CERO;
  let lineas = 0;
  for (const x of m) {
    if (!positivo(x.valor)) continue;
    lineas++;
    if (x.naturaleza === 'D') debito = debito.sumar(x.valor);
    else credito = credito.sumar(x.valor);
  }
  return { debito, credito, lineas };
}

/**
 * Orden en que setAsientosContables inserta las filas: integros guarda los movimientos en
 * `movimientos[grupo][cuenta][centroCosto][]`, así que salen agrupados por cuenta (en el orden en
 * que apareció cada una) y, dentro de la cuenta, por centro de costo. No se suman: cada movimiento
 * es una fila.
 */
export function ordenLibro(m: readonly MovimientoNomina[]): MovimientoNomina[] {
  const cuentas = new Map<string, Map<number, MovimientoNomina[]>>();
  for (const x of m) {
    let porCentro = cuentas.get(x.cuenta);
    if (!porCentro) cuentas.set(x.cuenta, (porCentro = new Map<number, MovimientoNomina[]>()));
    const cc = x.idCentroCosto ?? -1;
    const lista = porCentro.get(cc);
    if (lista) lista.push(x);
    else porCentro.set(cc, [x]);
  }
  return [...cuentas.values()].flatMap((porCentro) => [...porCentro.values()].flat());
}

/** validarContrapartida (tolerancia 0,01) con el mensaje de integros. */
export function errorPartidaDobleNomina(m: readonly MovimientoNomina[]): string | null {
  const { debito, credito } = totalesAsiento(m);
  const d = debito.redondear(2);
  const c = credito.redondear(2);
  const fijo = (x: Decimal) => {
    const [e, f = ''] = x.toString().split('.');
    return `${e}.${(f + '00').slice(0, 2)}`;
  };
  const valores = `[Debito: ${fijo(d)}][Credito: ${fijo(c)}]`;
  if (positivo(d) && positivo(c)) {
    if (!d.restar(c).absoluto().mayorQue(D('0.01'))) return null;
    return `Error. No hay partida doble en el registro del documento. ${valores}`;
  }
  return `Error. No hay partida doble en el registro del documento ${valores}`;
}

/**
 * Empleados cuyo asiento no cuadra (débitos ≠ créditos). Corrige Dolibarr: solo decía "No hay
 * partida doble" sin decir de quién; el caso típico es una deducción mayor que lo devengado (el
 * neto negativo se guarda en 0 y el asiento queda corto por esa diferencia).
 */
export function descuadresPorEmpleado(
  m: readonly MovimientoNomina[],
  filas: readonly Pick<FilaContable, 'idUsuario' | 'nombre' | 'ref'>[],
): ErrorAsiento[] {
  const saldo = new Map<string, { debito: Decimal; credito: Decimal }>();
  for (const x of m) {
    const s = saldo.get(x.ref) ?? { debito: CERO, credito: CERO };
    if (x.naturaleza === 'D') s.debito = s.debito.sumar(x.valor);
    else s.credito = s.credito.sumar(x.valor);
    saldo.set(x.ref, s);
  }
  const out: ErrorAsiento[] = [];
  for (const f of filas) {
    const s = saldo.get(f.ref);
    if (!s || !s.debito.restar(s.credito).absoluto().mayorQue(D('0.01'))) continue;
    out.push({
      id_empleado: f.idUsuario,
      empleado: f.nombre,
      tipo: 'Descuadre',
      entidad: f.ref,
      detalle:
        `El asiento de este empleado no cuadra: débitos $${pesos(s.debito)}, créditos $${pesos(s.credito)}.` +
        (s.credito.mayorQue(s.debito)
          ? ' Las deducciones superan lo devengado (el neto quedó en 0): revise las deducciones y libranzas de su liquidación.'
          : ''),
      solucion: 'revisar_liquidacion',
    });
  }
  return out;
}

/**
 * _primaSinLiquidarAlValidar: año y semestre de la prima si la liquidación es la que la paga (la que
 * cierra el último día de junio, o cualquiera de diciembre); null si no aplica.
 */
export function semestrePrimaAlValidar(fin: string): { anio: number; semestre: 1 | 2 } | null {
  const f = fin.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return null;
  const anio = Number(f.slice(0, 4));
  const mes = Number(f.slice(5, 7));
  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  if (mes === 6 && Number(f.slice(8, 10)) === ultimoDia) return { anio, semestre: 1 };
  if (mes === 12) return { anio, semestre: 2 };
  return null;
}

export function mensajePrimaSinLiquidar(anio: number, semestre: 1 | 2): string {
  const periodo = semestre === 1 ? 'enero a junio' : 'julio a diciembre';
  const plazo = semestre === 1 ? '30 de junio' : '20 de diciembre';
  return (
    `La prima de servicios (${periodo} de ${anio}) no está liquidada para ningún empleado y vence el ${plazo}. ` +
    'Antes de validar esta nómina, liquida la prima en Liquidar Prima → Crear Primas y vuelve a guardar la nómina para que la incluya ' +
    '(o págala con egreso en la pestaña Pago anticipado).'
  );
}

export const ETIQUETAS_PASIVO: Record<string, string> = {
  cesantias: 'Cesantías',
  intereses_cesantias: 'Intereses de cesantías',
  prima: 'Prima',
  vacaciones: 'Vacaciones',
  salarios_por_pagar: 'Salarios por pagar',
};

/** Texto de advertencia: saldo de pasivo laboral a nombre del empleado registrado como tercero. */
export function advertenciaTerceroEmpleado(
  empleado: string,
  cuenta: string,
  conceptos: readonly string[],
  saldo: Decimal,
  tercero: string,
  cedula: string,
): string {
  const etiqueta = conceptos.map((c) => ETIQUETAS_PASIVO[c] ?? c).join(' / ');
  return `${empleado.trim()}: la cuenta ${cuenta} (${etiqueta}) tiene un saldo de $${pesos(saldo)} a nombre del tercero "${tercero}" (NIT ${cedula}) y no del empleado. Los pagos y la liquidación del contrato no lo tienen en cuenta: trasládalo al empleado con una nota contable.`;
}

/** Texto de advertencia: cesantías o intereses provisionados a nombre del fondo. */
export function advertenciaFondo(
  fondo: string,
  cuenta: string,
  conceptos: readonly string[],
  saldo: Decimal,
): string {
  const etiqueta = conceptos.map((c) => ETIQUETAS_PASIVO[c] ?? c).join(' / ');
  return `El fondo "${fondo}" tiene un saldo de $${pesos(saldo)} en la cuenta ${cuenta} (${etiqueta}). Es lo provisionado a sus afiliados a nombre del fondo; los pagos de cesantías e intereses y la liquidación del contrato solo ven lo que está a nombre de cada empleado. Trasládalo a cada empleado con una nota contable.`;
}
