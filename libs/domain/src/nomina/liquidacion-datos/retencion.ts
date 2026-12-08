import { Decimal } from '@erp/shared';

/**
 * Datos para el asistente de retención en la fuente del liquidador (GET /payroll/{id}/month de
 * api_nomina.class.php, getPayrollByMonth): acumulados del empleado según su procedimiento de
 * retención, días de licencia del período y, en junio y diciembre, los acumulados semestrales.
 * El cálculo de la retención lo hace el liquidador con estos datos.
 */

/** Tipos de contrato de prestación de servicios (honorarios / servicios): retención por tarifa. */
const CONTRATOS_SERVICIOS = new Set([106, 109]);
export const esContratoServicios = (tipo: number) => CONTRATOS_SERVICIOS.has(tipo);

/** Parámetros que manda el liquidador (query string). */
export interface EntradaRetencion {
  /** Salario del período (devengado), en pesos. */
  salarioPeriodo: Decimal;
  /** Porcentaje del empleado (withholdingpercent; 4 si no tiene). */
  porcentaje: Decimal;
  /** tipo_contrato que manda el liquidador (0 si no llega). */
  tipoContrato: number;
  /** withholdingmethod que manda el liquidador: se devuelve tal cual. */
  metodo: string | null;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  /** Mes (1-12) y año del período. */
  mes: number;
  anio: number;
  /** Inicio del período 'YYYY-MM-DD'. */
  inicio: string;
}

/** Perfil de retención del empleado (llx_user_extrafields). */
export interface PerfilRetencion {
  metodo: number;
  porcentaje: string | null;
  tipoContrato: number;
  /** Tarifa del concepto de contrato (c_conceptos_contratos.value) o null si no tiene. */
  tarifaConcepto: string | null;
  fechaIngreso: string | null;
  dependientes: string | null;
  interesesVivienda: string | null;
  medicinaPrepagada: string | null;
}

/** Sumas de liquidaciones guardadas (total_devengado, salud, pension, fondo_solidaridad). */
export interface SumasLiquidaciones {
  devengado: Decimal;
  salud: Decimal;
  pension: Decimal;
  fondo: Decimal;
}

/** Valor entero de PHP (int) sobre un texto decimal. */
const entero = (v: string | null) => Decimal.desdeTexto(String(Math.trunc(Number(v ?? 0)) || 0));
const CIEN = Decimal.desdeTexto('100');
const CENTAVO = Decimal.desdeTexto('0.01');
/** (int) de PHP sobre un monto: trunca los decimales. */
const truncar = (d: Decimal) => Decimal.desdeTexto(d.toString().split('.')[0]);

/**
 * date('Ym', strtotime(fechaingreso)) como número: sin fecha de ingreso PHP da 197001 (la época),
 * así que el empleado cuenta como antiguo.
 */
export function anioMesIngreso(fecha: string | null): number {
  const m = /^(\d{4})-(\d{2})/.exec(fecha ?? '');
  return m && m[1] !== '0000' ? Number(`${m[1]}${m[2]}`) : 197001;
}

/**
 * Ventana del período donde se buscan licencias para el procedimiento 1 (switch de $_GET['period']):
 * 2.ª quincena del 15 al 30, 4.ª semana del 23 al 30, si no del 1 al 30 del mes.
 */
export function ventanaLicencias(anio: number, mes: number, periodo: string): [string, string] {
  const p = (n: number) => String(n).padStart(2, '0');
  const base = `${anio}-${p(mes)}`;
  const desde = periodo === '2' ? 15 : periodo === '4' ? 23 : 1;
  return [`${base}-${p(desde)}`, `${base}-30`];
}

const MS_DIA = 86_400_000;
const instante = (f: string) =>
  Date.parse(`${f.length === 10 ? `${f} 00:00:00` : f}Z`.replace(' ', 'T'));
/** DateTime::diff()->days de PHP: días completos entre dos fechas, sin signo. */
const diasDiff = (a: string, b: string) => Math.floor(Math.abs(instante(b) - instante(a)) / MS_DIA);

/**
 * Días de licencia dentro del período (procedimiento 1), con las tres reglas del PHP: licencia
 * dentro del período, que empieza en él, o que termina en él.
 */
export function diasLicenciaPeriodo(
  licencias: Array<{ ida: string; vuelta: string }>,
  inicio: string,
  fin: string,
): number {
  let dias = 0;
  const ti = instante(inicio);
  const tf = instante(fin);
  for (const l of licencias) {
    const ida = instante(l.ida);
    const vuelta = instante(l.vuelta);
    if (ti < ida && vuelta < tf) dias += diasDiff(l.ida, l.vuelta);
    else if (ida <= tf && ida > ti) dias += diasDiff(l.ida, fin);
    else if (vuelta >= ti && ida < ti) dias += diasDiff(inicio, l.vuelta);
  }
  return dias;
}

export type DatosRetencion = Record<string, string | number | boolean | null>;

/** Tipo de acumulado semestral que pide junio / diciembre (o ninguno). */
export function semestralDelPeriodo(
  mes: number,
  anio: number,
  fechaIngreso: string | null,
): { meses: number; desde: string } | null {
  const ingreso = anioMesIngreso(fechaIngreso);
  if ((mes === 6 || mes === 12) && Number(`${anio}01`) > ingreso) {
    return { meses: mes === 6 ? 6 : 13, desde: `${anio}-01-01` };
  }
  if (mes === 12 && Number(`${anio}06`) > ingreso) return { meses: 6, desde: `${anio}-06-01` };
  return null;
}

/**
 * Arma la respuesta de getPayrollByMonth con los datos ya consultados:
 *  - Procedimiento 1 (mensual): solo el período actual; los contratos de servicios usan la tarifa
 *    del concepto de contrato (4 % redondeado si no tiene).
 *  - Procedimiento 2 (semestral): acumula lo liquidado en el año antes del período.
 *  - Junio y diciembre: acumulados semestrales y las deducciones del empleado.
 */
export function datosRetencion(entrada: {
  e: EntradaRetencion;
  perfil: PerfilRetencion;
  /** Procedimiento 2: lo liquidado en el año antes del período. */
  anteriores: SumasLiquidaciones | null;
  /** Junio / diciembre: lo liquidado en el semestre (o año). */
  semestrales: SumasLiquidaciones | null;
  semestral: { meses: number } | null;
  diasLicencia: number;
}): DatosRetencion {
  const { e, perfil } = entrada;
  const r: DatosRetencion = { withholdingmethod: e.metodo, biannual: false };
  const servicios = esContratoServicios(e.tipoContrato) || esContratoServicios(perfil.tipoContrato);
  const porTarifa = (base: Decimal) => base.multiplicar(e.porcentaje).dividir(CIEN);
  const tipoServicios = e.tipoContrato || perfil.tipoContrato;

  if (perfil.metodo === 1) {
    if (servicios) {
      r.allsalaries = porTarifa(e.salarioPeriodo).toString();
      r.wholeValue = r.allsalaries;
      r.tipo_contrato = tipoServicios;
    } else {
      r.allsalaries = e.salarioPeriodo.toString();
    }
    r.allhealth = e.salud.toString();
    r.allpension = e.pension.toString();
    r.allSolidarityFundBiannual = e.fondoSolidaridad.toString();
    if (esContratoServicios(perfil.tipoContrato)) {
      const base = Decimal.desdeTexto(String(r.allsalaries));
      const tarifa = perfil.tarifaConcepto;
      // empty() de PHP: sin concepto, '' o '0' → 4 %
      if (tarifa === null || tarifa === '' || tarifa === '0') {
        // roundDec(x * 0.04, -2): a centavos; menos de un centavo PHP devolvía false
        const v = base.multiplicar(Decimal.desdeTexto('0.04'));
        r.wholeValue = CENTAVO.mayorQue(v) ? false : v.redondear(2).toString();
      } else {
        // Corrige Dolibarr: (int) truncaba las tarifas con decimales (3.5 % quedaba en 3 %)
        r.wholeValue = base.multiplicar(Decimal.desdeValorPhp(tarifa)).dividir(CIEN).toString();
      }
    }
  } else if (perfil.metodo === 2 && entrada.anteriores) {
    const a = entrada.anteriores;
    const total = truncar(a.devengado).sumar(e.salarioPeriodo);
    if (servicios) {
      r.allsalaries = porTarifa(total).toString();
      r.wholeValue = r.allsalaries;
      r.tipo_contrato = tipoServicios;
    } else {
      r.allsalaries = total.toString();
    }
    r.allhealth = truncar(a.salud).sumar(e.salud).toString();
    r.allpension = truncar(a.pension).sumar(e.pension).toString();
    r.allSolidarityFundBiannual = truncar(a.fondo).sumar(e.fondoSolidaridad).toString();
  }
  if (perfil.metodo === 2)
    r.withholdingpercent = Decimal.desdeValorPhp(perfil.porcentaje).toString();
  r.diasLicencia = entrada.diasLicencia;

  if (entrada.semestral) {
    r.biannual = true;
    r.monthsQty = entrada.semestral.meses;
    const s = entrada.semestrales;
    if (s) {
      r.allsalariesBiannual = truncar(s.devengado).sumar(e.salarioPeriodo).toString();
      r.allhealthBiannual = truncar(s.salud).sumar(e.salud).toString();
      r.allpensionBiannual = truncar(s.pension).sumar(e.pension).toString();
      r.allSolidarityFundBiannual = truncar(s.fondo).sumar(e.fondoSolidaridad).toString();
      r.dependantsDeductions = entero(perfil.dependientes).toString();
      r.housingDeductions = entero(perfil.interesesVivienda).toString();
      r.prepaidDeductions = entero(perfil.medicinaPrepagada).toString();
    }
  }
  return r;
}
