import { type Decimal } from '@erp/shared';
import { exoneradoParafiscales, normalizarTasa, TASAS_LEGALES } from './aportes.js';
import { aPesos, CERO, dec, noNegativo } from './redondeo.js';

/**
 * Provisiones y aportes del empleador por cada fila de nómina (un empleado en una liquidación).
 * Es la ÚNICA fórmula: la usaban los asientos contables (NominaContable::procesar) y el módulo
 * Provisiones (ProvisionesNomina::calcularEsperado / recalcularMes) a través de
 * `NominaContable::calcularProvisionesEmpleado` y `calcularParafiscalesEmpleado`.
 * docs/nomina-reglas-prestaciones.md §9.
 *
 *   base prestaciones = devengado − prima pagada en el período
 *   IBC (base aportes) = devengado − auxilio − prima pagada − vacaciones compensadas
 *   base vacaciones   = IBC − vacaciones disfrutadas pagadas
 *   base caja         = IBC + vacaciones compensadas − incapacidades
 *
 *   cesantías  = base prestaciones × CESANTIAS (8,33 %)
 *   intereses  = cesantías × INTERES (12 %)          → 0 si en la fila se pagaron intereses
 *   prima      = base prestaciones × PRIMA (8,33 %)  → 0 si en la fila se pagó la prima
 *   vacaciones = base vacaciones × VACACIONES (4,17 %), sin bajar de 0
 *   pensión    = IBC × 12 % (0 si es pensionado)
 *   caja       = base caja × 4 % (sin exoneración)
 *   salud, SENA, ICBF = IBC × 8,5 % / 2 % / 3 % (0 si exonerado art. 114-1)
 *   ARL        = la calculada al guardar la nómina (se toma tal cual)
 *
 * Cada valor se redondea al peso por fila (empleado y liquidación), como los asientos.
 *
 * Corrige Dolibarr: la ficha de una liquidación (liquidador_cardAg.php) mostraba otras
 * provisiones con fórmulas propias: cesantías y prima = devengado del período × días / 360 (un
 * 1/24 del valor correcto en una quincena), vacaciones = salario devengado × días / 720 e
 * intereses = 1 % de las cesantías provisionadas. Ahora la ficha debe usar esta función.
 */

/** Tasas de provisión configuradas (constantes CESANTIAS, INTERES, PRIMA, VACACIONES). */
export interface TasasProvision {
  cesantias: Decimal;
  intereses: Decimal;
  prima: Decimal;
  vacaciones: Decimal;
}

/** Tasas por defecto del módulo (sql/data.sql). */
export const TASAS_PROVISION_DEFECTO: TasasProvision = {
  cesantias: dec('0.0833'),
  intereses: dec('0.12'),
  prima: dec('0.0833'),
  vacaciones: dec('0.0417'),
};

/** Tasas de los aportes del empleador que pueden quedar exonerados, ya normalizadas. */
export interface TasasAportesEmpresa {
  salud: Decimal;
  sena: Decimal;
  icbf: Decimal;
}

/** Normaliza las constantes SALUD_EMPRESA, SENA e ICBF con `normalizarTasa`. */
export function tasasAportesEmpresa(config: {
  SALUD_EMPRESA?: string | number | null;
  SENA?: string | number | null;
  ICBF?: string | number | null;
}): TasasAportesEmpresa {
  return {
    salud: normalizarTasa(config.SALUD_EMPRESA, TASAS_LEGALES.SALUD_EMPRESA),
    sena: normalizarTasa(config.SENA, TASAS_LEGALES.SENA),
    icbf: normalizarTasa(config.ICBF, TASAS_LEGALES.ICBF),
  };
}

/** Lo que se necesita de una fila de `llx_nomina_liquidador`. */
export interface FilaProvision {
  totalDevengado: Decimal;
  auxilioTransporte: Decimal;
  /** valor_prima_periodo: prima pagada en esta nómina. */
  primaPagada: Decimal;
  /** valor_vacaciones_periodo: vacaciones pagadas (disfrutadas + compensadas). */
  vacacionesPagadas: Decimal;
  /** Parte compensada en dinero de `vacacionesPagadas` (`vacacionesCompensadasFila`). */
  vacacionesCompensadas: Decimal;
  /** intereses_cesantias: intereses pagados en esta nómina. */
  interesesPagados: Decimal;
  /** Suma de sueldo_incapacidad_eps / _empresa / _arl / _100. */
  incapacidades: Decimal;
  /** arl ya calculada al guardar la nómina. */
  arl: Decimal;
  pensionado: boolean;
  /** Salario mensual del empleado (para la exoneración). */
  salarioMensual: Decimal;
  /**
   * La prima del semestre (Crear Primas, hasta el cierre) ya se pagó con egreso validado en una
   * fecha que esta nómina alcanza (`primaPagadaConEgreso`): no se provisiona.
   */
  primaPagadaConEgreso?: boolean;
}

/** Provisiones y aportes de una fila. */
export interface ProvisionFila {
  basePrestaciones: Decimal;
  baseAportes: Decimal;
  baseVacaciones: Decimal;
  baseCaja: Decimal;
  vacacionesCompensadas: Decimal;
  vacacionesDisfrutadas: Decimal;
  cesantias: Decimal;
  intereses: Decimal;
  prima: Decimal;
  vacaciones: Decimal;
  pensionPatronal: Decimal;
  caja: Decimal;
  arl: Decimal;
  exonerado: boolean;
  salud: Decimal;
  sena: Decimal;
  icbf: Decimal;
  /** Salud, SENA e ICBF sin la exoneración (para explicar cuánto se ahorra). */
  sinExoneracion: { salud: Decimal; sena: Decimal; icbf: Decimal };
  /** cesantías + intereses + prima + vacaciones. */
  totalPrestaciones: Decimal;
}

/**
 * Provisión de prestaciones y aportes del empleador de UNA fila de nómina
 * (`calcularProvisionesEmpleado` + `calcularParafiscalesEmpleado`).
 */
export function provisionFila(
  fila: FilaProvision,
  tasas: TasasProvision,
  aportes: { tasas: TasasAportesEmpresa; empresaExonerada: boolean; smmlv: Decimal },
): ProvisionFila {
  const vacacionesPagadas = noNegativo(fila.vacacionesPagadas);
  const vacacionesCompensadas = vacacionesPagadas.mayorQue(CERO)
    ? noNegativo(
        fila.vacacionesCompensadas.mayorQue(vacacionesPagadas)
          ? vacacionesPagadas
          : fila.vacacionesCompensadas,
      )
    : CERO;
  const vacacionesDisfrutadas = noNegativo(vacacionesPagadas.restar(vacacionesCompensadas));

  const basePrestaciones = fila.totalDevengado.restar(fila.primaPagada);
  const baseAportes = fila.totalDevengado
    .restar(fila.auxilioTransporte)
    .restar(fila.primaPagada)
    .restar(vacacionesCompensadas);
  const baseVacaciones = baseAportes.restar(vacacionesDisfrutadas);
  const baseCaja = noNegativo(baseAportes.sumar(vacacionesCompensadas).restar(fila.incapacidades));

  const cesantias = aPesos(basePrestaciones.multiplicar(tasas.cesantias));
  const intereses = fila.interesesPagados.mayorQue(CERO)
    ? CERO
    : aPesos(cesantias.multiplicar(tasas.intereses));
  // Prima pagada en esta nómina, o la del semestre ya pagada con egreso: su nota llevó al gasto lo
  // que faltaba por provisionar (NominaContable::calcularProvisionesEmpleado).
  const prima =
    fila.primaPagada.mayorQue(CERO) || fila.primaPagadaConEgreso === true
      ? CERO
      : aPesos(basePrestaciones.multiplicar(tasas.prima));
  const vacaciones = noNegativo(aPesos(baseVacaciones.multiplicar(tasas.vacaciones)));

  const exonerado = exoneradoParafiscales({
    empresaExonerada: aportes.empresaExonerada,
    salarioMensual: fila.salarioMensual,
    smmlv: aportes.smmlv,
  });
  const sinExoneracion = {
    salud: aPesos(baseAportes.multiplicar(aportes.tasas.salud)),
    sena: aPesos(baseAportes.multiplicar(aportes.tasas.sena)),
    icbf: aPesos(baseAportes.multiplicar(aportes.tasas.icbf)),
  };

  return {
    basePrestaciones,
    baseAportes,
    baseVacaciones,
    baseCaja,
    vacacionesCompensadas,
    vacacionesDisfrutadas,
    cesantias,
    intereses,
    prima,
    vacaciones,
    pensionPatronal: fila.pensionado
      ? CERO
      : aPesos(baseAportes.multiplicar(TASAS_LEGALES.PENSION_EMPRESA)),
    caja: aPesos(baseCaja.multiplicar(TASAS_LEGALES.CAJA)),
    arl: fila.arl,
    exonerado,
    salud: exonerado ? CERO : sinExoneracion.salud,
    sena: exonerado ? CERO : sinExoneracion.sena,
    icbf: exonerado ? CERO : sinExoneracion.icbf,
    sinExoneracion,
    totalPrestaciones: cesantias.sumar(intereses).sumar(prima).sumar(vacaciones),
  };
}

/** Conceptos que se guardan en la fila mensual APR-AAAA-MM de `llx_provisiones_empleador`. */
export const CONCEPTOS_PROVISION_MES = [
  'cesantias',
  'interes_cesantias',
  'prima_servicios',
  'provision_vacaciones',
  'pension',
  'caja_compensacion',
  'riesgos_laborales',
  'salud',
  'sena',
  'icbf',
  'total',
  'total_neto',
] as const;
export type ConceptoProvisionMes = (typeof CONCEPTOS_PROVISION_MES)[number];

/** Aportes del empleador de una liquidación de contrato pagada en el mes. */
export interface AportesLiquidacionContrato {
  pensionEmpleador: Decimal;
  arl: Decimal;
  /** IBC, incapacidades y vacaciones compensadas al retiro, para la caja. */
  ibc: Decimal;
  incapacidades: Decimal;
  vacaciones: Decimal;
}

/** Caja de una liquidación de contrato: `round(max(0, IBC − incapacidades + vacaciones) × 4 %)`. */
export function cajaLiquidacionContrato(l: AportesLiquidacionContrato): Decimal {
  return aPesos(
    noNegativo(l.ibc.restar(l.incapacidades).sumar(l.vacaciones)).multiplicar(TASAS_LEGALES.CAJA),
  );
}

/**
 * Totales del mes (`calcularEsperado` + `recalcularMes`): suma de las filas de nómina del mes más
 * los aportes del empleador (pensión, caja y ARL) de las liquidaciones de contrato pagadas en el
 * mes. `total` = prestaciones; `total_neto` = devengado. Ya redondeados al peso.
 */
export function provisionMes(
  filas: readonly { provision: ProvisionFila; totalDevengado: Decimal }[],
  liquidacionesContrato: readonly AportesLiquidacionContrato[] = [],
): Record<ConceptoProvisionMes, Decimal> {
  const t = Object.fromEntries(CONCEPTOS_PROVISION_MES.map((k) => [k, CERO])) as Record<
    ConceptoProvisionMes,
    Decimal
  >;
  const sumar = (k: ConceptoProvisionMes, v: Decimal) => {
    t[k] = t[k].sumar(v);
  };
  for (const { provision: p, totalDevengado } of filas) {
    sumar('cesantias', p.cesantias);
    sumar('interes_cesantias', p.intereses);
    sumar('prima_servicios', p.prima);
    sumar('provision_vacaciones', p.vacaciones);
    sumar('pension', p.pensionPatronal);
    sumar('caja_compensacion', p.caja);
    sumar('riesgos_laborales', p.arl);
    sumar('salud', p.salud);
    sumar('sena', p.sena);
    sumar('icbf', p.icbf);
    sumar('total', p.totalPrestaciones);
    sumar('total_neto', totalDevengado);
  }
  for (const l of liquidacionesContrato) {
    sumar('pension', l.pensionEmpleador);
    sumar('caja_compensacion', cajaLiquidacionContrato(l));
    sumar('riesgos_laborales', l.arl);
  }
  for (const k of CONCEPTOS_PROVISION_MES) t[k] = aPesos(t[k]);
  return t;
}

/** Lo pagado de una prestación al liquidar un contrato contra lo que estaba provisionado. */
export interface CruceProvision {
  pagado: Decimal;
  provisionCancelada: Decimal;
  gastoNoProvisionado: Decimal;
  excesoProvision: Decimal;
}

/** `liquidacionesContratoMes`: cuánto del pago cancela provisión y cuánto es gasto o exceso. */
export function cruceProvision(pagado: Decimal, provisionado: Decimal): CruceProvision {
  const prov = noNegativo(provisionado);
  return {
    pagado,
    provisionCancelada: pagado.mayorQue(prov) ? prov : pagado,
    gastoNoProvisionado: noNegativo(pagado.restar(provisionado)),
    excesoProvision: noNegativo(provisionado.restar(pagado)),
  };
}
