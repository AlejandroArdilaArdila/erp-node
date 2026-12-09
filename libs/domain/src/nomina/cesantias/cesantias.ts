import { Decimal } from '@erp/shared';
import {
  aplicaAuxilioTransporte,
  basePrimaCesantias,
  type Cesantias,
  cesantiasPeriodo,
  esContratoCivil,
  type NovedadNoComputable,
  rangoAnualCesantias,
  salarioPromedio,
} from '../prestaciones/index.js';

/**
 * Cesantías anuales de un empleado (api_cesantias.class.php, pestaña "Crear"): arma las entradas
 * para la librería de prestaciones. Aquí NO hay fórmulas: días, base, cesantías e intereses salen
 * de `nomina/prestaciones` (docs/nomina-reglas-prestaciones.md §3, §5 y §6).
 */

/** Lo que se sabe de un empleado para liquidar sus cesantías de un año. */
export interface EmpleadoCesantias {
  idUsuario: number;
  /** Fecha de ingreso AAAA-MM-DD. */
  ingreso: string;
  /** Salario del empleado (llx_user.salary), sin auxilio. */
  salario: Decimal;
  tipoContrato: number | null;
  /** ue.notlivefar = 1: vive cerca, sin auxilio de transporte. */
  viveCerca: boolean;
  /**
   * Lo liquidado en nómina en el año (status 1 y 2): devengado SIN auxilio de transporte, prima ni
   * vacaciones pagadas, y los días que paga ese devengado (trabajados + descanso en vacaciones).
   */
  devengadoNeto: Decimal;
  diasLiquidados: number;
  /** Inasistencias no remuneradas, suspensiones y licencias no remuneradas del año. */
  novedades: readonly NovedadNoComputable[];
}

/** Salario mínimo y auxilio de transporte del año (ParametrosNominaService.valoresAnio). */
export interface ValoresAnio {
  smmlv: Decimal;
  auxilio: Decimal;
}

/** Resultado para la grilla y para guardar. */
export interface CalculoCesantias extends Cesantias {
  /** Auxilio mensual sumado a la base (0 si no aplica). */
  auxilio: Decimal;
  origenBase: 'promedio' | 'ultimo' | 'manual';
  /** true si el corte (31 de diciembre) todavía no llega: es una proyección. */
  proyectado: boolean;
}

/**
 * Cesantías e intereses del año para un empleado.
 *
 * - Período: 1 de enero (o el ingreso) al 31 de diciembre (`rangoAnualCesantias`).
 * - Días: días 360 del período menos los no computables (`cesantiasPeriodo`).
 * - Base: `basePrimaCesantias` con el promedio de lo liquidado en el año (el PHP SIEMPRE
 *   promediaba; la regla de los 3 meses del art. 253 es una decisión pendiente del equipo) más el
 *   auxilio de transporte del año si le aplica. Sin nóminas en el año, el salario del empleado.
 * - `baseManual`: la base que nómina corrige a mano en la grilla (la única columna editable).
 *
 * Contratos civiles (106 / 109) no tienen cesantías: el llamador ya los excluye; aquí dan 0.
 */
export function calcularCesantias(
  e: EmpleadoCesantias,
  anio: number,
  valores: ValoresAnio,
  hoy: string,
  baseManual?: Decimal,
): CalculoCesantias {
  const { desde, corte } = rangoAnualCesantias(anio);
  const civil = esContratoCivil(e.tipoContrato);
  const auxilioAplica = aplicaAuxilioTransporte({
    salario: e.salario,
    smmlv: valores.smmlv,
    tipoContrato: e.tipoContrato,
    viveCerca: e.viveCerca,
  });
  const auxilio = auxilioAplica ? valores.auxilio : Decimal.CERO;
  const promedio = salarioPromedio(e.devengadoNeto, e.diasLiquidados);
  const base = civil
    ? null
    : baseManual
      ? { base: baseManual, origen: 'manual' as const, auxilio: Decimal.CERO }
      : basePrimaCesantias({
          salarioActual: e.salario,
          promedioDevengado: promedio,
          salarioVariable: true,
          auxilioMensual: auxilio,
        });
  const r = cesantiasPeriodo({
    ingreso: e.ingreso,
    desde,
    corte,
    base: base?.base ?? Decimal.CERO,
    novedades: e.novedades,
  });
  return {
    ...r,
    auxilio: base?.auxilio ?? Decimal.CERO,
    origenBase: base?.origen ?? 'ultimo',
    proyectado: corte > hoy,
  };
}

/** Consecutivo visible de una cesantía registrada (CES-00012). */
export const refCesantia = (id: number): string => `CES-${String(id).padStart(5, '0')}`;

/** Estado de egreso validado en integros_comprobantes_egresos. */
export const EGRESO_VALIDADO = 10;
