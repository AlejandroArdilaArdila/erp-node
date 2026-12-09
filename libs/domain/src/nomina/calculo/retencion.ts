import { Decimal } from '@erp/shared';
import { js, nrnd, redondearJs, type ValorJs, verdadero } from './js.js';
import type { TipoNomina } from './periodo.js';

/**
 * Retención en la fuente de la fila del liquidador (abrirRetencion, _retRoute, _retAbrirHonorarios,
 * _retAplicarSemestralDirecto, el asistente _retIniciarWizard / _retRenderPaso1–4, _retBracket y
 * _retAplicarModoQuincenal de custom/nomina/js/nomina2.js). Lo que el usuario digita en el asistente
 * (catálogos de rentas de trabajo, ingresos no constitutivos y rentas exentas) llega en `catalogos`.
 */

/** Respuesta de `retencion/:idUsuario` (payroll/{id}/month de api_nomina). */
export interface DatosRetencion {
  wholeValue?: ValorJs;
  withholdingmethod?: ValorJs;
  allsalaries?: ValorJs;
  biannual?: ValorJs;
  withholdingpercent?: ValorJs;
  monthsQty?: ValorJs;
  diasLicencia?: ValorJs;
  dependantsDeductions?: ValorJs;
  housingDeductions?: ValorJs;
  prepaidDeductions?: ValorJs;
  allsalariesBiannual?: ValorJs;
  allSolidarityFundBiannual?: ValorJs;
}

/** Lo que usa de la fila (ya calculada con `calcularEmpleado`). */
export interface FilaRetencion {
  salary?: ValorJs;
  salarioDevengado?: ValorJs;
  fondoSolidaridad?: ValorJs;
  withholdingmethod?: ValorJs;
  dependents?: ValorJs;
  housingInterest?: ValorJs;
  prepaidHealth?: ValorJs;
}

/** Valores digitados por concepto (id → valor) en cada paso del asistente. */
export interface CatalogosRetencion {
  trabajo?: Record<string, ValorJs>;
  noConstitutivos?: Record<string, ValorJs>;
  exentas?: Record<string, ValorJs>;
}

export interface ParametrosRetencion {
  tipoNomina: TipoNomina;
  /** Quincena (o semana) del período. */
  periodo: number;
  /** RETENCION_MODO_QUINCENAL y RETENCION_QUINCENA_COMPLETA. */
  modoQuincenal: string;
  quincenaCompleta: ValorJs;
  /** UVT del año (no UVT_RETENCION). */
  uvt: ValorJs;
}

export type CaminoRetencion =
  'honorarios' | 'semestral-directo' | 'procedimiento-1' | 'procedimiento-2';

export type ResultadoRetencion =
  | { camino: 'no-aplica' | 'sin-metodo' }
  | {
      camino: CaminoRetencion;
      /** Retención mensual y la que se aplica en este período (modo quincenal). */
      mensual: Decimal;
      retencion: Decimal;
      /** Lo que queda en la fila como `allsalaries` (base del fondo de solidaridad quincenal). */
      allsalaries: Decimal;
      /** Procedimiento 2 recalculado: el porcentaje que se guarda (2 decimales). */
      withholdingpercent?: Decimal;
      /** Los pasos del asistente (retencionJson / retfntconfiguration). */
      detalle: Record<string, Decimal>;
    };

const D = (t: string) => Decimal.desdeTexto(t);
const minimo = (...v: Decimal[]) => v.reduce((a, b) => (a.mayorQue(b) ? b : a));
const total = (c: Record<string, ValorJs> | undefined) =>
  Object.values(c ?? {}).reduce<Decimal>((a, b) => a.sumar(js(b)), Decimal.CERO);
/** `a ?? b` de JS. */
const oBien = (a: ValorJs, b: ValorJs): ValorJs => (a === null || a === undefined ? b : a);

/** Tabla del art. 383 E.T. en UVT: desde, tasa marginal y UVT fijas (_retBracket). */
const TABLA_383: Array<[number, string, number]> = [
  [2300, '0.39', 770],
  [945, '0.37', 268],
  [640, '0.35', 162],
  [360, '0.33', 69],
  [150, '0.28', 10],
  [95, '0.19', 0],
];

/**
 * _retBracket con la base en UVT expresada como `base / uvt` (sin dividir, para no redondear):
 * `nrnd((base/uvt − desde) × tasa × uvt + fijas × uvt, p)`. Con `p = 3`, `nrnd` deja miles.
 */
function tabla383(base: Decimal, uvt: Decimal, p: number, baseEnUvt?: Decimal): Decimal {
  for (const [desde, tasa, fijas] of TABLA_383) {
    const umbral = uvt.multiplicar(D(String(desde)));
    const supera = baseEnUvt ? baseEnUvt.mayorQue(D(String(desde))) : base.mayorQue(umbral);
    if (!supera) continue;
    const exceso = baseEnUvt
      ? baseEnUvt.restar(D(String(desde))).multiplicar(uvt)
      : base.restar(umbral);
    return nrnd(exceso.multiplicar(D(tasa)).sumar(uvt.multiplicar(D(String(fijas)))), p);
  }
  return Decimal.CERO;
}

/** _retAplicarModoQuincenal: quincenal dividida a la mitad, o completa en una sola quincena. */
export function aplicarModoQuincenal(mensual: Decimal, p: ParametrosRetencion): Decimal {
  if (p.tipoNomina !== 2) return redondearJs(mensual);
  if (p.modoQuincenal === 'completa') {
    const q = p.quincenaCompleta === undefined ? 2 : js(p.quincenaCompleta).aNumero();
    return p.periodo === q ? redondearJs(mensual) : Decimal.CERO;
  }
  return redondearJs(mensual.dividir(D('2')));
}

/** La retención del empleado en el período (o por qué no aplica). */
export function calcularRetencion(
  fila: FilaRetencion,
  datos: DatosRetencion,
  catalogos: CatalogosRetencion,
  p: ParametrosRetencion,
): ResultadoRetencion {
  // Honorarios / servicios: el valor mensual ya calculado por el servidor.
  if (datos.wholeValue !== undefined) {
    const mensual = redondearJs(js(datos.wholeValue));
    return {
      camino: 'honorarios',
      mensual,
      retencion: aplicarModoQuincenal(mensual, p),
      allsalaries: mensual,
      detalle: {},
    };
  }
  const metodo = js(oBien(datos.withholdingmethod, fila.withholdingmethod)).toString();
  if (metodo === '1' && datos.allsalaries === undefined) return { camino: 'no-aplica' };
  if (metodo !== '1' && metodo !== '2') return { camino: 'sin-metodo' };
  const semestral = metodo === '2';
  const biannual = semestral && verdadero(datos.biannual);

  // Procedimiento 2 fuera de junio y diciembre: el porcentaje guardado sobre el acumulado.
  if (semestral && !biannual) {
    const allsalaries = js(datos.allsalaries);
    const mensual = redondearJs(
      allsalaries.multiplicar(js(datos.withholdingpercent)).dividir(D('100')),
    );
    return {
      camino: 'semestral-directo',
      mensual,
      retencion: aplicarModoQuincenal(mensual, p),
      allsalaries,
      detalle: {},
    };
  }

  // Asistente (procedimiento 1, y 2 en junio y diciembre).
  const meses = verdadero(js(datos.monthsQty)) ? js(datos.monthsQty) : D('1');
  const salarioBase = js(fila.salary);
  const diasLicencia = js(datos.diasLicencia);
  const dependientes = js(oBien(datos.dependantsDeductions, fila.dependents));
  const vivienda = js(oBien(datos.housingDeductions, fila.housingInterest));
  const prepagada = js(oBien(datos.prepaidDeductions, fila.prepaidHealth));
  const allsalariesActual = js(datos.allsalaries);
  let devengado = js(fila.salarioDevengado);
  let fondo: Decimal;
  if (biannual) {
    devengado = redondearJs(js(datos.allsalariesBiannual).sumar(js(fila.salarioDevengado)));
    fondo = js(datos.allSolidarityFundBiannual);
  } else {
    if (p.tipoNomina === 1 || p.tipoNomina === 2) devengado = redondearJs(js(datos.allsalaries));
    fondo = js(fila.fondoSolidaridad);
  }

  // Paso 1: ingresos laborales. Paso 2: menos no constitutivos (salud y pensión al 4 % del salario).
  const ingresos = devengado.sumar(total(catalogos.trabajo));
  const saludNC = nrnd(salarioBase.multiplicar(D('0.04')));
  const pensionNC = nrnd(salarioBase.multiplicar(D('0.04')));
  const noConstitutivos = fondo
    .sumar(saludNC)
    .sumar(pensionNC)
    .sumar(total(catalogos.noConstitutivos));
  const ingresoNeto = ingresos.restar(noConstitutivos);
  // Paso 3: menos deducciones (dependientes, vivienda, prepagada), licencia y rentas exentas.
  const deducciones = nrnd(dependientes.sumar(vivienda).sumar(prepagada));
  const licencia = verdadero(diasLicencia)
    ? nrnd(diasLicencia.multiplicar(ingresos).dividir(D('30')), 3)
    : Decimal.CERO;
  const rentaExenta = ingresoNeto.restar(
    licencia.sumar(deducciones).sumar(total(catalogos.exentas)),
  );

  // Paso 4.
  const uvt = js(p.uvt);
  const detalle: Record<string, Decimal> = {
    salaryOnWithHoldingApplied: ingresos,
    salaryNonConstitutiveIncomeApplied: ingresoNeto,
    salaryExemptIncome: rentaExenta,
  };
  let mensual: Decimal;
  let withholdingpercent: Decimal | undefined;
  if (!semestral) {
    const exenta25 = nrnd(rentaExenta.multiplicar(D('0.25')));
    const tope40 = nrnd(ingresoNeto.multiplicar(D('0.40')));
    const deduccionesMas25 = nrnd(deducciones.sumar(licencia).sumar(exenta25));
    const max420 = nrnd(uvt.multiplicar(D('420')));
    const base = nrnd(ingresoNeto.restar(minimo(max420, deduccionesMas25, tope40)));
    Object.assign(detalle, {
      baseexemptIncomeat25: exenta25,
      exemptIncomingAt40: tope40,
      deductionsExemptIncomingPlus25: deduccionesMas25,
      maxAllow: max420,
      withholdingbase: base,
      // base / UVT (el JavaScript lo guarda sin redondear)
      uvtwithholdingbase: verdadero(uvt) ? base.dividir(uvt) : Decimal.CERO,
    });
    mensual =
      uvt.mayorQue(Decimal.CERO) || Decimal.CERO.mayorQue(uvt)
        ? tabla383(base, uvt, 0)
        : Decimal.CERO;
  } else {
    const exenta25 = nrnd(rentaExenta.multiplicar(D('0.25')), 3);
    const tope40 = nrnd(ingresoNeto.multiplicar(D('0.40')), 3);
    const deduccionesExentas = nrnd(exenta25.sumar(rentaExenta).sumar(deducciones), 3);
    const max = uvt.multiplicar(D('5040'));
    const sub = ingresoNeto.restar(minimo(max, deduccionesExentas, tope40));
    const dividida = nrnd(sub.dividir(meses), 3);
    const enUvt = verdadero(uvt) ? redondearJs(dividida.dividir(uvt)) : Decimal.CERO;
    const retencionMes = tabla383(dividida, uvt, 3, enUvt);
    // Como el JavaScript: (retención / base) / UVT de la base × 100 (ver pendientes-equipo.md).
    const porcentaje = verdadero(dividida)
      ? retencionMes
          .dividir(dividida)
          .dividir(verdadero(enUvt) ? enUvt : D('1'))
          .multiplicar(D('100'))
      : Decimal.CERO;
    // acumulado × porcentaje / 100, multiplicando primero (el porcentaje es diminuto: con 8
    // decimales perdería precisión).
    const divisor = dividida.multiplicar(verdadero(enUvt) ? enUvt : D('1'));
    mensual = verdadero(dividida)
      ? redondearJs(allsalariesActual.multiplicar(retencionMes).dividir(divisor))
      : Decimal.CERO;
    withholdingpercent = redondearJs(porcentaje.multiplicar(D('100'))).dividir(D('100'));
    Object.assign(detalle, {
      baseexemptIncomeat25: exenta25,
      exemptIncomingAt40: tope40,
      deductionsExemptIncoming: deduccionesExentas,
      maxAllow: max,
      Subwithholdingbase: sub,
      withholdingbaseDivided: dividida,
      uvtwithholdingbase: enUvt,
      withholdingPercentage: porcentaje,
    });
  }
  const retencion = aplicarModoQuincenal(mensual, p);
  return {
    camino: semestral ? 'procedimiento-2' : 'procedimiento-1',
    mensual,
    retencion,
    allsalaries: semestral ? allsalariesActual : ingresos,
    withholdingpercent,
    detalle,
  };
}
