import { Decimal } from '@erp/shared';
import {
  aPesos,
  type ConceptoProvisionMes,
  dec,
  TASAS_LEGALES,
  type TasasAportesEmpresa,
  tasasAportesEmpresa,
  type TasasProvision,
} from '../prestaciones/index.js';
import { type FilaNominaMes } from './provisiones.tipos.js';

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

/** `(int)$obj->intereses_cesantias > 0` del PHP: menos de un peso no cuenta como pagado. */
export const interesesPagados = (f: FilaNominaMes): boolean => !dec(1).mayorQue(f.interesesPagados);

/** Decimal a texto para la respuesta (los null siguen null). */
export const txt = (d: Decimal | null | undefined): string | null =>
  d === null || d === undefined ? null : d.toString();
