import { type Decimal } from '@erp/shared';
import {
  type CruceProvision,
  type ProvisionFila,
  cajaLiquidacionContrato,
  CONCEPTOS_PROVISION_MES,
  cruceProvision,
  provisionFila,
  provisionMes,
} from '../prestaciones/provisiones.js';
import { CERO } from '../prestaciones/redondeo.js';
import { explicarFila } from './provisiones-explicacion.reglas.js';
import { type ConfigProvisiones, interesesPagados, txt } from './provisiones.js';
import {
  type EmpleadoEsperado,
  type EsperadoMes,
  type FilaNominaMes,
  type LiquidacionContratoFila,
  type LiquidacionMes,
  type Totales,
} from './provisiones.tipos.js';

/**
 * Lo esperado del mes (calcularEsperado): provisión de cada fila de nómina, cruces con la
 * liquidación de contrato y totales. Funciones puras.
 */

export const vacio = (): Totales =>
  Object.fromEntries(CONCEPTOS_PROVISION_MES.map((k) => [k, CERO])) as Totales;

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

/** Totales a texto, con las claves en el orden de CONCEPTOS. */
export function totalesTexto(
  t: Partial<Record<string, Decimal | null>>,
): Record<string, string | null> {
  return Object.fromEntries(CONCEPTOS_PROVISION_MES.map((k) => [k, txt(t[k] ?? null)]));
}

/** Totales sin conceptos (todos en cero). */
export const totalesVacios = vacio;
