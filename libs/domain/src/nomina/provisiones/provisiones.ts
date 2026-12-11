import { Decimal } from '@erp/shared';
import {
  aPesos,
  type AportesLiquidacionContrato,
  cajaLiquidacionContrato,
  CERO,
  CONCEPTOS_PROVISION_MES,
  type ConceptoProvisionMes,
  type CruceProvision,
  cruceProvision,
  dec,
  type ProvisionFila,
  provisionFila,
  provisionMes,
  proporcion,
  TASAS_LEGALES,
  type TasasAportesEmpresa,
  tasasAportesEmpresa,
  type TasasProvision,
} from '../prestaciones/index.js';

/**
 * Provisiones mensuales del empleador (llx_provisiones_empleador, filas APR-AAAA-MM): armado puro
 * de lo esperado, la auditoría y el detalle con su explicación (ProvisionesNomina de
 * custom/nomina/services/ProvisionesNomina.service.php y explicarProvisionesEmpleado de
 * NominaContable). Las FÓRMULAS salen de `prestaciones` (provisionFila, provisionMes,
 * cajaLiquidacionContrato, cruceProvision): aquí solo se suman filas y se arman los textos.
 */

/** Columnas de llx_provisiones_empleador que se comparan / recalculan (ProvisionesNomina::CONCEPTOS). */
export const CONCEPTOS: Record<ConceptoProvisionMes, string> = {
  cesantias: 'Cesantías',
  interes_cesantias: 'Intereses cesantías',
  prima_servicios: 'Prima',
  provision_vacaciones: 'Vacaciones',
  pension: 'Pensión patronal',
  caja_compensacion: 'Caja compensación',
  riesgos_laborales: 'ARL',
  salud: 'Salud empresa',
  sena: 'SENA',
  icbf: 'ICBF',
  total: 'Total prestaciones',
  total_neto: 'Total devengado',
};

/** Texto general de cada motivo (para el total de varios empleados). */
export const MOTIVOS: Record<string, string> = {
  EXONERADO_114_1: 'exonerados por el Art. 114-1 E.T. (ganan menos de 10 SMMLV)',
  PENSIONADO: 'pensionados: no se hace aporte patronal',
  PRIMA_PAGADA: 'con prima pagada en la liquidación: no se provisiona',
  VACACIONES_DISFRUTADAS: 'tomaron vacaciones: la provisión se calcula solo sobre lo trabajado',
  INTERESES_PAGADOS: 'con intereses de cesantías pagados en la liquidación: no se provisiona',
  ARL_DIAS_NO_LABORADOS: 'con días sin cotizar ARL (vacaciones, licencia o incapacidad)',
};

/** Constantes que lee el módulo. */
export const CONSTANTES_PROVISIONES = [
  'CESANTIAS',
  'INTERES',
  'VACACIONES',
  'PRIMA',
  'SALUD_EMPRESA',
  'SENA',
  'ICBF',
  'exempt_from_payment',
  'SALARIO_MINIMO',
  'NOMINA_PROVISIONES_TOLERANCIA',
] as const;

/** Configuración del cálculo, ya interpretada. */
export interface ConfigProvisiones {
  tasas: TasasProvision;
  aportes: { tasas: TasasAportesEmpresa; empresaExonerada: boolean; smmlv: Decimal };
  /** Diferencia tolerada por redondeo (NOMINA_PROVISIONES_TOLERANCIA, $100 si no está). */
  tolerancia: Decimal;
}

const flotante = (v: unknown): Decimal => Decimal.desdeValorPhp(v);

/**
 * Interpreta las constantes como el PHP: tasas de provisión con `(float)` (sin configurar = 0),
 * aportes de la empresa normalizados (tasaAporteEmpresa), empresa exonerada si
 * `exempt_from_payment` no es "0" (sin configurar también cuenta como exonerada).
 */
export function configDe(v: ReadonlyMap<string, string>): ConfigProvisiones {
  const tol = v.get('NOMINA_PROVISIONES_TOLERANCIA') ?? '';
  return {
    tasas: {
      cesantias: flotante(v.get('CESANTIAS')),
      intereses: flotante(v.get('INTERES')),
      prima: flotante(v.get('PRIMA')),
      vacaciones: flotante(v.get('VACACIONES')),
    },
    aportes: {
      tasas: tasasAportesEmpresa({
        SALUD_EMPRESA: v.get('SALUD_EMPRESA') ?? null,
        SENA: v.get('SENA') ?? null,
        ICBF: v.get('ICBF') ?? null,
      }),
      empresaExonerada: (v.get('exempt_from_payment') ?? '') !== '0',
      smmlv: flotante(v.get('SALARIO_MINIMO')),
    },
    tolerancia: tol === '' ? dec(100) : flotante(tol),
  };
}

/** Referencia de la fila del mes: APR-AAAA-MM. */
export const refProvision = (anio: number, mes: number): string =>
  `APR-${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}`;

/** `$ 1.234.567` como NominaContable::fmtPesos (sin espacio, al peso). */
export function fmtPesos(v: Decimal): string {
  const t = aPesos(v).toString();
  const neg = t.startsWith('-');
  const abs = neg ? t.slice(1) : t;
  return `$${neg ? '-' : ''}${abs.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** 0.0833 → "8,33%"; con `yaEsPorcentaje`, 0.522 → "0,522%" (NominaContable::fmtPct). */
export function fmtPct(tasa: Decimal, yaEsPorcentaje = false): string {
  const p = (yaEsPorcentaje ? tasa : tasa.multiplicar(dec(100))).redondear(3);
  const [ent, frac = ''] = p.toString().split('.');
  const txt = `${ent},${frac.padEnd(3, '0')}`.replace(/0+$/, '').replace(/,$/, '');
  return `${txt}%`;
}

/** Fila de llx_nomina_liquidador del mes con lo que necesita el cálculo y la explicación. */
export interface FilaNominaMes {
  /** rowid de llx_nomina_liquidador. */
  idFila?: number;
  idUsuario: number;
  nombre: string;
  idLiquidacion: number;
  totalDevengado: Decimal;
  auxilioTransporte: Decimal;
  primaPagada: Decimal;
  /** La prima del semestre ya se pagó con egreso hasta el fin de esta nómina (`primaPagadaConEgreso`). */
  primaPagadaConEgreso?: boolean;
  vacacionesPagadas: Decimal;
  /** Vacaciones compensadas en dinero incluidas en `vacacionesPagadas` (vacacionesCompensadasFila). */
  vacacionesCompensadas: Decimal;
  /** intereses_cesantias tal como está en la fila. */
  interesesPagados: Decimal;
  incapacidades: Decimal;
  arl: Decimal;
  pensionado: boolean;
  salarioMensual: Decimal;
  /** Aportes a cargo del empleado (solo se muestran). */
  saludEmpleado: Decimal;
  pensionEmpleado: Decimal;
  fondoSolidaridad: Decimal;
  /** Clase de riesgo ARL y su tarifa en porcentaje (0.522 = 0,522 %). */
  riesgoDescripcion: string | null;
  riesgoValor: Decimal;
}

/** Liquidación (llx_liquidaciones_totales) del mes. */
export interface LiquidacionMes {
  id: number;
  ref: string;
  status: number;
}

/** Liquidación de contrato pagada en el mes (llx_nomina_liquidacion_contrato). */
export interface LiquidacionContratoFila extends AportesLiquidacionContrato {
  idUsuario: number;
  nombre: string;
  fechaRetiro: string;
  idNotaContable: number | null;
  /** caja guardada al pagar la nota. */
  cajaNota: Decimal;
  pagado: Record<'prima' | 'cesantias' | 'intereses' | 'vacaciones', Decimal>;
  provisionado: Record<'prima' | 'cesantias' | 'intereses' | 'vacaciones', Decimal>;
}

/** Explicación de un valor (concepto → {valor, base, base_label, tasa, formula, motivo…}). */
export interface Explicacion {
  valor: Decimal;
  base: Decimal | null;
  base_label: string | null;
  tasa: Decimal | null;
  formula: string;
  motivo_codigo: string | null;
  motivo_texto: string | null;
  clase?: string;
  sin_exoneracion?: Decimal;
}

/** Empleado de lo esperado: valores por concepto y la explicación opcional. */
export interface EmpleadoEsperado {
  fk_user: number;
  nombre: string;
  fk_liquidacion: number;
  liquidacion: string;
  base_prestaciones: Decimal;
  base_aportes: Decimal;
  valores: Record<ConceptoProvisionMes, Decimal>;
  provision: ProvisionFila;
  explicacion?: Record<string, Explicacion>;
}

export type Totales = Record<ConceptoProvisionMes, Decimal>;

const vacio = (): Totales =>
  Object.fromEntries(CONCEPTOS_PROVISION_MES.map((k) => [k, CERO])) as Totales;

/** Resultado de lo esperado en el mes (calcularEsperado). */
export interface EsperadoMes {
  /** Suma sin redondear (para comparar y mostrar). */
  totales: Totales;
  /** Lo que se guarda en la fila APR: `provisionMes` (al peso). */
  guardar: Totales;
  porLiquidacion: Map<number, Totales>;
  empleados: EmpleadoEsperado[];
  liquidaciones: LiquidacionMes[];
  liquidacionesContrato: LiquidacionContratoFila[];
  aportesLiquidaciones: {
    pension: Decimal;
    caja_compensacion: Decimal;
    riesgos_laborales: Decimal;
  };
  avisos: string[];
}

/**
 * Año y semestre de la prima que cubre una nómina, por el mes de su inicio
 * (NominaContable::primaSemestrePagadaConEgreso). null si la fecha no es válida.
 */
export function semestrePrimaDeNomina(
  periodoInicio: string,
): { anio: number; semestre: 1 | 2 } | null {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(periodoInicio);
  if (!m) return null;
  return { anio: Number(m[1]), semestre: Number(m[2]) <= 6 ? 1 : 2 };
}

/**
 * ¿La prima del semestre (Crear Primas, que cubre hasta el cierre) ya se pagó con un egreso
 * validado en una fecha que esta nómina alcanza? Solo las nóminas que terminan el día del pago o
 * después dejan de provisionarla: las anteriores sí provisionan (es la provisión que consume el
 * pago). `fechaPago` es la del primer egreso validado de esa prima (null = sin pagar con egreso).
 * Los anticipos no cuentan: pagan solo lo causado.
 */
export function primaPagadaConEgreso(
  periodoInicio: string,
  periodoFin: string,
  fechaPago: string | null,
): boolean {
  if (!fechaPago || !semestrePrimaDeNomina(periodoInicio)) return false;
  const fin = (periodoFin || periodoInicio).slice(0, 10);
  return fin >= fechaPago.slice(0, 10);
}

/** Valores de la fila APR que aporta una fila de nómina. */
function valoresFila(p: ProvisionFila, totalDevengado: Decimal): Totales {
  return {
    cesantias: p.cesantias,
    interes_cesantias: p.intereses,
    prima_servicios: p.prima,
    provision_vacaciones: p.vacaciones,
    pension: p.pensionPatronal,
    caja_compensacion: p.caja,
    riesgos_laborales: p.arl,
    salud: p.salud,
    sena: p.sena,
    icbf: p.icbf,
    total: p.totalPrestaciones,
    total_neto: totalDevengado,
  };
}

/** `(int)$obj->intereses_cesantias > 0` del PHP: menos de un peso no cuenta como pagado. */
const interesesPagados = (f: FilaNominaMes): boolean => !dec(1).mayorQue(f.interesesPagados);

/** Provisión de una fila con la fórmula única (`provisionFila`). */
export function provisionDeFila(f: FilaNominaMes, cfg: ConfigProvisiones): ProvisionFila {
  return provisionFila(
    {
      totalDevengado: f.totalDevengado,
      auxilioTransporte: f.auxilioTransporte,
      primaPagada: f.primaPagada,
      primaPagadaConEgreso: f.primaPagadaConEgreso === true,
      vacacionesPagadas: f.vacacionesPagadas,
      vacacionesCompensadas: f.vacacionesCompensadas,
      interesesPagados: interesesPagados(f) ? f.interesesPagados : CERO,
      incapacidades: f.incapacidades,
      arl: f.arl,
      pensionado: f.pensionado,
      salarioMensual: f.salarioMensual,
    },
    cfg.tasas,
    cfg.aportes,
  );
}

/**
 * Lo que corresponde al mes según sus nóminas (filas status 1 y 2) y las liquidaciones de contrato
 * pagadas en el mes (calcularEsperado). Redondeo por fila, como los asientos.
 */
export function esperadoMes(entrada: {
  filas: readonly FilaNominaMes[];
  liquidaciones: readonly LiquidacionMes[];
  liquidacionesContrato: readonly LiquidacionContratoFila[];
  /** Empleados liquidados en un mes anterior que siguen con nómina: [{nombre, fechaRetiro}]. */
  retiradosAntes: ReadonlyArray<{ nombre: string; fechaRetiro: string }>;
  config: ConfigProvisiones;
  explicar?: boolean;
}): EsperadoMes {
  const { config } = entrada;
  const refs = new Map(entrada.liquidaciones.map((l) => [l.id, l.ref]));
  const totales = vacio();
  const porLiquidacion = new Map<number, Totales>();
  const empleados: EmpleadoEsperado[] = [];
  const paraGuardar: Array<{ provision: ProvisionFila; totalDevengado: Decimal }> = [];

  for (const f of entrada.filas) {
    const p = provisionDeFila(f, config);
    const valores = valoresFila(p, f.totalDevengado);
    let tl = porLiquidacion.get(f.idLiquidacion);
    if (!tl) porLiquidacion.set(f.idLiquidacion, (tl = vacio()));
    for (const k of CONCEPTOS_PROVISION_MES) {
      totales[k] = totales[k].sumar(valores[k]);
      tl[k] = tl[k].sumar(valores[k]);
    }
    paraGuardar.push({ provision: p, totalDevengado: f.totalDevengado });
    const emp: EmpleadoEsperado = {
      fk_user: f.idUsuario,
      nombre: f.nombre,
      fk_liquidacion: f.idLiquidacion,
      liquidacion: refs.get(f.idLiquidacion) ?? '',
      base_prestaciones: p.basePrestaciones,
      base_aportes: p.baseAportes,
      valores,
      provision: p,
    };
    if (entrada.explicar) emp.explicacion = explicarFila(f, p, config);
    empleados.push(emp);
  }

  // Aportes del empleador de las liquidaciones de contrato del mes (su nota los acredita con las
  // mismas etiquetas que la nómina)
  const aportesLiquidaciones = {
    pension: CERO,
    caja_compensacion: CERO,
    riesgos_laborales: CERO,
  };
  for (const lc of entrada.liquidacionesContrato) {
    const caja = cajaLiquidacionContrato(lc);
    aportesLiquidaciones.pension = aportesLiquidaciones.pension.sumar(lc.pensionEmpleador);
    aportesLiquidaciones.caja_compensacion = aportesLiquidaciones.caja_compensacion.sumar(caja);
    aportesLiquidaciones.riesgos_laborales = aportesLiquidaciones.riesgos_laborales.sumar(lc.arl);
  }
  totales.pension = totales.pension.sumar(aportesLiquidaciones.pension);
  totales.caja_compensacion = totales.caja_compensacion.sumar(
    aportesLiquidaciones.caja_compensacion,
  );
  totales.riesgos_laborales = totales.riesgos_laborales.sumar(
    aportesLiquidaciones.riesgos_laborales,
  );

  return {
    totales,
    guardar: provisionMes(paraGuardar, entrada.liquidacionesContrato),
    porLiquidacion,
    empleados,
    liquidaciones: [...entrada.liquidaciones],
    liquidacionesContrato: [...entrada.liquidacionesContrato],
    aportesLiquidaciones,
    avisos: entrada.retiradosAntes.map(
      (r) =>
        `${r.nombre} fue liquidado el ${r.fechaRetiro} y tiene nómina en este mes: se le está provisionando después del retiro.`,
    ),
  };
}

/** ¿El mes lleva fila APR? Sí si tiene nóminas o liquidaciones de contrato. */
export const hayMovimiento = (e: EsperadoMes): boolean =>
  e.empleados.length > 0 || e.liquidacionesContrato.length > 0;

/** Lo pagado de una liquidación de contrato frente a lo provisionado, por concepto. */
export function crucesLiquidacionContrato(
  lc: LiquidacionContratoFila,
): Record<'prima' | 'cesantias' | 'intereses' | 'vacaciones', CruceProvision> {
  const c = (k: 'prima' | 'cesantias' | 'intereses' | 'vacaciones') =>
    cruceProvision(lc.pagado[k], lc.provisionado[k]);
  return {
    prima: c('prima'),
    cesantias: c('cesantias'),
    intereses: c('intereses'),
    vacaciones: c('vacaciones'),
  };
}

const ex = (
  valor: Decimal,
  base: Decimal | null,
  baseLabel: string | null,
  tasa: Decimal | null,
  formula: string,
  codigo: string | null = null,
  textoMotivo: string | null = null,
): Explicacion => ({
  valor,
  base,
  base_label: baseLabel,
  tasa,
  formula,
  motivo_codigo: codigo,
  motivo_texto: textoMotivo,
});

/**
 * Explicación de cada valor de una fila con LOS MISMOS números del cálculo
 * (explicarProvisionesEmpleado): el texto lo arma el servidor para que nunca se separe de la
 * fórmula. Toda fórmula termina en "= $valor".
 */
export function explicarFila(
  f: FilaNominaMes,
  c: ProvisionFila,
  cfg: ConfigProvisiones,
): Record<string, Explicacion> {
  const P = fmtPesos;
  const t = cfg.tasas;
  const vacPagadas = c.vacacionesDisfrutadas;
  const vacCompensadas = c.vacacionesCompensadas;
  const baseVac = c.baseAportes.restar(vacPagadas);
  const out: Record<string, Explicacion> = {};

  out.cesantias = ex(
    c.cesantias,
    c.basePrestaciones,
    'Base prestaciones',
    t.cesantias,
    `Cesantías = Base prestaciones ${P(c.basePrestaciones)} × ${fmtPct(t.cesantias)} = ${P(c.cesantias)}`,
  );

  out.interes_cesantias = c.intereses.mayorQue(CERO)
    ? ex(
        c.intereses,
        c.cesantias,
        'Cesantías',
        t.intereses,
        `Intereses cesantías = Cesantías ${P(c.cesantias)} × ${fmtPct(t.intereses)} = ${P(c.intereses)}`,
      )
    : interesesPagados(f)
      ? ex(
          CERO,
          c.cesantias,
          'Cesantías',
          t.intereses,
          'Intereses cesantías = $0',
          'INTERESES_PAGADOS',
          `Se pagaron intereses de cesantías en esta liquidación (${P(f.interesesPagados)}): no se provisiona.`,
        )
      : ex(
          c.intereses,
          c.cesantias,
          'Cesantías',
          t.intereses,
          `Intereses cesantías = Cesantías ${P(c.cesantias)} × ${fmtPct(t.intereses)} = ${P(c.intereses)}`,
        );

  out.prima_servicios = f.primaPagada.mayorQue(CERO)
    ? ex(
        CERO,
        c.basePrestaciones,
        'Base prestaciones',
        t.prima,
        'Prima = $0',
        'PRIMA_PAGADA',
        `La prima se pagó en esta liquidación (${P(f.primaPagada)}): no se provisiona y se cancela la provisión acumulada.`,
      )
    : f.primaPagadaConEgreso === true
      ? ex(
          CERO,
          c.basePrestaciones,
          'Base prestaciones',
          t.prima,
          'Prima = $0',
          'PRIMA_PAGADA',
          'La prima del semestre ya se pagó completa con egreso: no se provisiona.',
        )
      : ex(
          c.prima,
          c.basePrestaciones,
          'Base prestaciones',
          t.prima,
          `Prima = Base prestaciones ${P(c.basePrestaciones)} × ${fmtPct(t.prima)} = ${P(c.prima)}`,
        );

  const tomo = vacPagadas.mayorQue(CERO);
  out.provision_vacaciones = ex(
    c.vacaciones,
    baseVac,
    'Base vacaciones',
    t.vacaciones,
    `Vacaciones = Base vacaciones ${P(baseVac)} × ${fmtPct(t.vacaciones)} = ${P(c.vacaciones)}`,
    tomo ? 'VACACIONES_DISFRUTADAS' : null,
    tomo
      ? `Tomó vacaciones (${P(vacPagadas)}): la provisión se calcula solo sobre lo trabajado (IBC ${P(c.baseAportes)} − vacaciones ${P(vacPagadas)}).`
      : null,
  );

  const tPension = TASAS_LEGALES.PENSION_EMPRESA;
  const compensadas = vacCompensadas.mayorQue(CERO);
  out.pension = f.pensionado
    ? ex(
        CERO,
        c.baseAportes,
        'Base aportes (IBC)',
        tPension,
        'Pensión patronal = $0',
        'PENSIONADO',
        'El empleado es pensionado: no se hace aporte patronal.',
      )
    : ex(
        c.pensionPatronal,
        c.baseAportes,
        'Base aportes (IBC)',
        tPension,
        `Pensión patronal = IBC ${P(c.baseAportes)} × ${fmtPct(tPension)} = ${P(c.pensionPatronal)}`,
        compensadas ? 'VACACIONES_COMPENSADAS' : null,
        compensadas
          ? `Las vacaciones compensadas en dinero (${P(vacCompensadas)}) no son base de aportes: no están en el IBC.`
          : null,
      );

  out.caja_compensacion = ex(
    c.caja,
    c.baseCaja,
    'Base caja (IBC sin incapacidades, con vacaciones compensadas)',
    TASAS_LEGALES.CAJA,
    `Caja = IBC sin incapacidades + vacaciones compensadas ${P(c.baseCaja)} × ${fmtPct(TASAS_LEGALES.CAJA)} (no tiene exoneración) = ${P(c.caja)}`,
  );

  // ARL: la clase y la tarifa salen del riesgo del empleado; la base es lo cotizado
  const tarifa = f.riesgoValor; // en porcentaje (0.522 = 0,522 %)
  const clase = (f.riesgoDescripcion ?? '').trim() || 'Riesgo sin configurar';
  const conTarifa = tarifa.mayorQue(CERO);
  const baseArl = conTarifa ? aPesos(proporcion(c.arl, 100, tarifa)) : CERO;
  const arlCompleta = conTarifa ? aPesos(proporcion(c.baseAportes, tarifa, 100)) : CERO;
  const menos = conTarifa && arlCompleta.restar(c.arl).mayorQue(dec(1));
  out.riesgos_laborales = ex(
    c.arl,
    baseArl,
    'Base ARL',
    tarifa.dividir(dec(100)),
    `ARL = ${clase} ${fmtPct(tarifa, true)} × ${P(baseArl)} = ${P(c.arl)}`,
    menos ? 'ARL_DIAS_NO_LABORADOS' : null,
    menos
      ? `No se cotiza ARL sobre días de vacaciones, licencia o incapacidad (sobre todo el IBC ${P(c.baseAportes)} sería ${P(arlCompleta)}).`
      : null,
  );
  out.riesgos_laborales.clase = `${clase} ${fmtPct(tarifa, true)}`;

  // Salud empresa, SENA, ICBF (exoneración por empleado)
  const tope = cfg.aportes.smmlv.multiplicar(dec(10));
  for (const [k, label] of [
    ['salud', 'Salud empresa'],
    ['sena', 'SENA'],
    ['icbf', 'ICBF'],
  ] as const) {
    const tasa = cfg.aportes.tasas[k];
    const sin = c.sinExoneracion[k];
    out[k] = c.exonerado
      ? ex(
          CERO,
          c.baseAportes,
          'Base aportes (IBC)',
          tasa,
          `${label} = $0`,
          'EXONERADO_114_1',
          `Exonerada (Art. 114-1 E.T.): el empleado gana menos de 10 SMMLV (${P(tope)}). Sin exoneración sería ${P(sin)} (${fmtPct(tasa)} de ${P(c.baseAportes)}).`,
        )
      : ex(
          c[k],
          c.baseAportes,
          'Base aportes (IBC)',
          tasa,
          `${label} = IBC ${P(c.baseAportes)} × ${fmtPct(tasa)} = ${P(c[k])}`,
        );
    out[k].sin_exoneracion = sin;
  }

  // A cargo del empleado (descontado de su salario; no es costo de la empresa)
  out.salud_empleado = ex(
    f.saludEmpleado,
    null,
    null,
    null,
    `Salud a cargo del empleado (descontada en la nómina) = ${P(f.saludEmpleado)}`,
  );
  out.pension_empleado = ex(
    f.pensionEmpleado,
    null,
    null,
    null,
    `Pensión a cargo del empleado (descontada en la nómina) = ${P(f.pensionEmpleado)}`,
  );
  out.fsp_empleado = ex(
    f.fondoSolidaridad,
    null,
    null,
    null,
    `Fondo de solidaridad pensional a cargo del empleado = ${P(f.fondoSolidaridad)}`,
  );

  out.total = ex(
    c.totalPrestaciones,
    null,
    null,
    null,
    `Total prestaciones = Cesantías ${P(c.cesantias)} + Intereses ${P(c.intereses)} + Prima ${P(c.prima)} + Vacaciones ${P(c.vacaciones)} = ${P(c.totalPrestaciones)}`,
  );
  return out;
}

/** Texto del encabezado de cada concepto, con las tasas configuradas (ProvisionesNomina::encabezados). */
export function encabezados(cfg: ConfigProvisiones): Record<string, string> {
  const t = cfg.tasas;
  const a = cfg.aportes.tasas;
  const tope = fmtPesos(cfg.aportes.smmlv.multiplicar(dec(10)));
  return {
    cesantias: `Cesantías: ${fmtPct(t.cesantias)} de la base de prestaciones (un mes de salario por año). Base prestaciones = total devengado − prima pagada en el período (incluye auxilio de transporte).`,
    interes_cesantias: `Intereses de cesantías: ${fmtPct(t.intereses)} anual sobre las cesantías. No se provisiona en la liquidación donde se pagan (enero).`,
    prima_servicios: `Prima de servicios: ${fmtPct(t.prima)} de la base de prestaciones. No se provisiona en la liquidación donde se paga.`,
    provision_vacaciones: `Vacaciones: ${fmtPct(t.vacaciones)} de la base de vacaciones = IBC − vacaciones pagadas en el período (se provisiona solo lo trabajado). No incluye auxilio de transporte.`,
    pension: `Pensión patronal: ${fmtPct(TASAS_LEGALES.PENSION_EMPRESA)} del IBC, a cargo de la empresa. El empleado aporta otro 4 % (descontado de su salario): al fondo llega el 16 %. Los pensionados no generan aporte patronal.`,
    caja_compensacion: `Caja de compensación: ${fmtPct(TASAS_LEGALES.CAJA)} del IBC. No tiene exoneración.`,
    riesgos_laborales:
      'ARL: tarifa según la clase de riesgo del empleado, sobre lo cotizado (no se cotiza sobre días de vacaciones, licencia o incapacidad).',
    salud: `Salud empresa: ${fmtPct(a.salud)} del IBC. Exonerada (Art. 114-1 E.T.) para los empleados que ganan menos de 10 SMMLV (${tope}).`,
    sena: `SENA: ${fmtPct(a.sena)} del IBC. Exonerado (Art. 114-1 E.T.) para los empleados que ganan menos de 10 SMMLV (${tope}).`,
    icbf: `ICBF: ${fmtPct(a.icbf)} del IBC. Exonerado (Art. 114-1 E.T.) para los empleados que ganan menos de 10 SMMLV (${tope}).`,
    total: 'Total prestaciones = cesantías + intereses + prima + vacaciones.',
    total_neto: 'Total devengado de las nóminas del período (base del cálculo).',
    salud_empleado:
      'A cargo del empleado: 4 % de su IBC, descontado de su salario. No es costo de la empresa.',
    pension_empleado:
      'A cargo del empleado: 4 % de su IBC (+ fondo de solidaridad si gana 4 SMMLV o más), descontado de su salario. No es costo de la empresa.',
    fsp_empleado:
      'Fondo de solidaridad pensional a cargo del empleado (1 % a 2 % si gana 4 SMMLV o más).',
    total_seguridad_social: 'Salud empresa + pensión patronal + ARL (costo de la empresa).',
    total_parafiscales: 'Caja + ICBF + SENA (costo de la empresa).',
    total_empleado: 'Lo que se descuenta al empleado. No es costo de la empresa.',
  };
}

// ─── Auditoría ───────────────────────────────────────────────────────────────

/** Lo contabilizado por concepto; null = no se contabiliza en la nómina (no se compara). */
export type Contabilizado = Record<ConceptoProvisionMes, Decimal | null>;

/** Fila guardada del mes, ya leída como decimales. */
export type Guardado = Partial<Record<ConceptoProvisionMes, Decimal>> & { id: number };

export interface ConceptoAuditoria {
  concepto: ConceptoProvisionMes;
  label: string;
  guardado: Decimal;
  esperado: Decimal;
  contabilizado: Decimal | null;
  dif_guardado: Decimal;
  dif_contable: Decimal | null;
}

const supera = (d: Decimal, tol: Decimal) => d.absoluto().mayorQue(tol);

/** ¿La fila guardada difiere de lo esperado en algún concepto (más que la tolerancia)? */
export function difiereGuardado(
  guardado: Guardado | null,
  totales: Totales,
  tol: Decimal,
): boolean {
  return CONCEPTOS_PROVISION_MES.some((k) =>
    supera((guardado?.[k] ?? CERO).restar(totales[k]), tol),
  );
}

/** Comparación Guardado / Esperado / Contabilizado del mes (ProvisionesNomina::auditoria). */
export function auditoriaConceptos(
  guardado: Guardado | null,
  totales: Totales,
  contabilizado: Contabilizado,
  tol: Decimal,
): { conceptos: ConceptoAuditoria[]; alertaGuardado: boolean; alertaContable: boolean } {
  let alertaGuardado = false;
  let alertaContable = false;
  const conceptos = CONCEPTOS_PROVISION_MES.map((k): ConceptoAuditoria => {
    const vg = guardado?.[k] ?? CERO;
    const ve = totales[k];
    const vc = contabilizado[k];
    const d1 = vg.restar(ve);
    const d2 = vc === null ? null : ve.restar(vc);
    if (supera(d1, tol)) alertaGuardado = true;
    if (d2 !== null && supera(d2, tol)) alertaContable = true;
    return {
      concepto: k,
      label: CONCEPTOS[k],
      guardado: vg,
      esperado: ve,
      contabilizado: vc,
      dif_guardado: d1,
      dif_contable: d2,
    };
  });
  return { conceptos, alertaGuardado, alertaContable };
}

// ─── Detalle de la pantalla ─────────────────────────────────────────────────

/** Valor de un concepto del detalle con su fórmula y motivo agregado. */
export interface ConceptoDetalle {
  valor: Decimal;
  formula: string;
  nota: string | null;
  motivo_codigo: string | null;
  motivo_texto: string | null;
  desglose?: { nomina: Decimal; liquidaciones: Decimal };
}

const CLAVES_DETALLE = [
  ...CONCEPTOS_PROVISION_MES,
  'salud_empleado',
  'pension_empleado',
  'fsp_empleado',
] as const;

const BLOQUES: Record<string, Array<[string, string]>> = {
  total_seguridad_social: [
    ['salud', 'Salud'],
    ['pension', 'Pensión'],
    ['riesgos_laborales', 'ARL'],
  ],
  total_parafiscales: [
    ['caja_compensacion', 'Caja'],
    ['icbf', 'ICBF'],
    ['sena', 'SENA'],
  ],
  total_empleado: [
    ['salud_empleado', 'Salud'],
    ['pension_empleado', 'Pensión'],
    ['fsp_empleado', 'Solidaridad'],
  ],
};

function valorDetalle(e: EmpleadoEsperado, k: string): Decimal {
  if (k === 'total_neto') return e.valores.total_neto;
  return e.explicacion?.[k]?.valor ?? (e.valores as Partial<Record<string, Decimal>>)[k] ?? CERO;
}

/**
 * Conceptos del detalle de un mes o de una liquidación (ProvisionesNomina::detalle): totales con
 * su fórmula (por liquidación, por clase de riesgo o por empleados), el motivo más frecuente y los
 * bloques (seguridad social, parafiscales, a cargo del empleado). Las liquidaciones de contrato se
 * suman solo en el mes completo.
 */
export function conceptosDetalle(
  esp: EsperadoMes,
  filas: readonly EmpleadoEsperado[],
  liquidacion: number | null,
  cfg: ConfigProvisiones,
): Record<string, ConceptoDetalle> {
  const P = fmtPesos;
  const refs = new Map(esp.liquidaciones.map((l) => [l.id, l.ref]));
  const totales = new Map<string, Decimal>(CLAVES_DETALLE.map((k) => [k, CERO]));
  const porLiq = new Map<number, Map<string, Decimal>>();
  for (const f of filas) {
    let tl = porLiq.get(f.fk_liquidacion);
    if (!tl) porLiq.set(f.fk_liquidacion, (tl = new Map<string, Decimal>()));
    for (const k of CLAVES_DETALLE) {
      const v = valorDetalle(f, k);
      totales.set(k, (totales.get(k) ?? CERO).sumar(v));
      tl.set(k, (tl.get(k) ?? CERO).sumar(v));
    }
  }

  const conceptos: Record<string, ConceptoDetalle> = {};
  for (const k of CLAVES_DETALLE) {
    const valor = totales.get(k) ?? CERO;
    if (filas.length === 0) {
      conceptos[k] = {
        valor: CERO,
        formula: 'Sin nóminas = $0',
        nota: null,
        motivo_codigo: 'SIN_NOMINAS',
        motivo_texto: 'No hay nóminas validadas en este período.',
      };
      continue;
    }
    // ARL: siempre el desglose por clase de riesgo y tarifa
    const porClase = new Map<string, { v: Decimal; n: number }>();
    if (k === 'riesgos_laborales') {
      for (const f of filas) {
        const x = f.explicacion?.riesgos_laborales;
        const clase = x?.clase ?? '';
        const prev = porClase.get(clase) ?? { v: CERO, n: 0 };
        porClase.set(clase, { v: prev.v.sumar(x?.valor ?? CERO), n: prev.n + 1 });
      }
    }
    let nota: string | null = null;
    if (porClase.size > 0) {
      nota = [...porClase].map(([c, d]) => `${c}: ${P(d.v)} (${d.n} empl.)`).join(' · ');
    } else if (k === 'caja_compensacion') {
      nota = '4 %: no tiene exoneración.';
    }
    let formula: string;
    if (!liquidacion && porLiq.size > 1) {
      formula = `${[...porLiq]
        .map(([id, tl]) => `${refs.get(id) ?? id} ${P(tl.get(k) ?? CERO)}`)
        .join(' + ')} = ${P(valor)}`;
    } else if (porClase.size > 0) {
      formula = `${[...porClase].map(([c, d]) => `${c}: ${P(d.v)}`).join(' + ')} = ${P(valor)}`;
    } else {
      formula = `Suma de ${filas.length} fila(s) de empleados = ${P(valor)}`;
    }
    // Motivo agregado: el más frecuente (empate: el primero que aparece)
    const codigos = new Map<string, EmpleadoEsperado[]>();
    for (const f of filas) {
      const cod = f.explicacion?.[k]?.motivo_codigo;
      if (cod) codigos.set(cod, [...(codigos.get(cod) ?? []), f]);
    }
    let codigo: string | null = null;
    let textoMotivo: string | null = null;
    if (codigos.size > 0) {
      let mejor: [string, EmpleadoEsperado[]] | null = null;
      for (const par of codigos) if (!mejor || par[1].length > mejor[1].length) mejor = par;
      const [cod, lista] = mejor as [string, EmpleadoEsperado[]];
      codigo = cod;
      const n = lista.length;
      if (cod === 'EXONERADO_114_1') {
        let sin = CERO;
        let ibc = CERO;
        for (const f of lista) {
          sin = sin.sumar(f.explicacion?.[k]?.sin_exoneracion ?? CERO);
          ibc = ibc.sumar(f.base_aportes);
        }
        const tasa = filas[0]?.explicacion?.[k]?.tasa ?? CERO;
        textoMotivo = `${
          n === filas.length
            ? `Exonerada (Art. 114-1 E.T.): los ${n} empleado(s) ganan menos de 10 SMMLV (`
            : `Exonerada para ${n} de ${filas.length} empleado(s), que ganan menos de 10 SMMLV (`
        }${P(cfg.aportes.smmlv.multiplicar(dec(10)))}). Sin exoneración sería ${P(sin)} (${fmtPct(tasa)} del IBC del período ${P(ibc)}).`;
      } else {
        textoMotivo = `${n} fila(s) de empleados ${MOTIVOS[cod] ?? ''}.`;
      }
    }
    conceptos[k] = { valor, formula, nota, motivo_codigo: codigo, motivo_texto: textoMotivo };
  }

  // Aportes del empleador de las liquidaciones de contrato del mes: se suman al concepto
  if (!liquidacion) {
    for (const [k, vLiq] of Object.entries(esp.aportesLiquidaciones)) {
      if (!vLiq.mayorQue(CERO)) continue;
      const c = conceptos[k];
      if (!c) continue;
      const vNom = c.valor;
      const suma = vNom.sumar(vLiq);
      c.valor = suma;
      c.nota =
        `${c.nota ?? ''} Nómina ${P(vNom)} + liquidaciones de contrato ${P(vLiq)} = ${P(suma)}.`.trim();
      c.formula = `Nómina ${P(vNom)} + liquidaciones de contrato ${P(vLiq)} = ${P(suma)}`;
      c.desglose = { nomina: vNom, liquidaciones: vLiq };
    }
  }

  // Totales de cada bloque de la pantalla
  for (const [kb, partes] of Object.entries(BLOQUES)) {
    let v = CERO;
    const txt: string[] = [];
    for (const [kp, lbl] of partes) {
      const vp = conceptos[kp]?.valor ?? CERO;
      v = v.sumar(vp);
      txt.push(`${lbl} ${P(vp)}`);
    }
    conceptos[kb] = {
      valor: v,
      formula: `${txt.join(' + ')} = ${P(v)}`,
      nota: null,
      motivo_codigo: null,
      motivo_texto: null,
    };
  }
  return conceptos;
}

/** Decimal a texto para la respuesta (los null siguen null). */
export const txt = (d: Decimal | null | undefined): string | null =>
  d === null || d === undefined ? null : d.toString();

/** Totales a texto, con las claves en el orden de CONCEPTOS. */
export function totalesTexto(
  t: Partial<Record<string, Decimal | null>>,
): Record<string, string | null> {
  return Object.fromEntries(CONCEPTOS_PROVISION_MES.map((k) => [k, txt(t[k] ?? null)]));
}

/** Explicación a texto para la respuesta. */
export function explicacionTexto(e: Record<string, Explicacion>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(e).map(([k, x]) => [
      k,
      {
        valor: x.valor.toString(),
        base: txt(x.base),
        base_label: x.base_label,
        tasa: txt(x.tasa),
        formula: x.formula,
        motivo_codigo: x.motivo_codigo,
        motivo_texto: x.motivo_texto,
        ...(x.clase !== undefined ? { clase: x.clase } : {}),
        ...(x.sin_exoneracion !== undefined
          ? { sin_exoneracion: x.sin_exoneracion.toString() }
          : {}),
      },
    ]),
  );
}

/** Totales sin conceptos (todos en cero). */
export const totalesVacios = vacio;
