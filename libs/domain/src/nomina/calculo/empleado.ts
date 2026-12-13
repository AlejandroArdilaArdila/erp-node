import { Decimal } from '@erp/shared';
import { entero, igualJs, js, nrnd, type ValorJs, verdadero } from './js.js';
import type { TipoNomina } from './periodo.js';

/**
 * Nómina de un empleado en el período: calcNetPay y sus funciones (calcEarnedSalary, calcAllowance,
 * calcSumExtras, calcExtraBonus, calcTotalEarned, calcHealth, calcPension, calcSolidarityFund,
 * calcTotalDeductions) de custom/nomina/js/nomina2.js, el liquidador de Dolibarr que calculaba en el
 * navegador. Mismos redondeos que el JavaScript (`nrnd`, `parseInt`), con `Decimal`.
 * Comparador: sql/diagnostico/comparar-nomina-calculo.mts (ejecuta el JavaScript original).
 */

/** Parámetros del año y de la empresa (variables globales del liquidador). */
export interface ParametrosCalculo {
  tipoNomina: TipoNomina;
  /** configuracion.salarioMinimo (del año). */
  salarioMinimo: ValorJs;
  /** valoresAuxilioTransporte.transportanceAllowance (del año). */
  auxilioTransporte: ValorJs;
  /** SM_TRANSPORTE: hasta cuántos salarios mínimos se paga el auxilio. */
  salariosAuxilioTransporte: ValorJs;
  /** prestacionesSociales.salud y .pension (fracción: 0.04). */
  tasaSalud: ValorJs;
  tasaPension: ValorJs;
}

/** Fila del liquidador (los nombres de campo de nomina2.js). Todo opcional, como en el JavaScript. */
export interface EntradaEmpleado {
  salary?: ValorJs;
  diasTrabajados?: ValorJs;
  diasDescansoVacaciones?: ValorJs;
  /** Nombre del tipo de contrato: "parcial" en el nombre es tiempo parcial. */
  tipo_contrato?: string | null;
  /** Id del tipo de contrato: 106 y 109 (aprendices), 107 (sin pensión). */
  id_contrato?: ValorJs;
  disability?: ValorJs;
  /** 1 = enfermedad general (empresa 2 días, EPS el resto); otro valor = ARL. */
  origenIncapacidad?: ValorJs;
  diasIncapacidad100?: ValorJs;
  /** Días 1-2 a cargo de la empresa en el período (servidor); null/ausente = 2, como antes. */
  diasIncapacidadEmpresa?: ValorJs | null;
  customAllowance?: ValorJs;
  notlivefar?: ValorJs;
  pensionado?: ValorJs;
  pensionado_descuenta_salud?: ValorJs;
  // Horas extra (valores ya calculados)
  diurnaTotal?: ValorJs;
  nocturnaTotal?: ValorJs;
  dominicalTotal?: ValorJs;
  dominicalNocturnaTotal?: ValorJs;
  extraNocturnaTotal?: ValorJs;
  dominicalExtraTotal?: ValorJs;
  dominicalExtraNocturnaTotal?: ValorJs;
  // Devengos
  bonosRecurrentes?: ValorJs;
  dotacion?: ValorJs;
  apoyo_sostenimiento?: ValorJs;
  teletrabajo?: ValorJs;
  bonificacion?: ValorJs;
  indemnizacion?: ValorJs;
  reintegro?: ValorJs;
  anticipos?: ValorJs;
  helpPay?: ValorJs;
  helpPayNs?: ValorJs;
  primaNs?: ValorJs;
  viaticos?: ValorJs;
  viaticosNs?: ValorJs;
  valorVacacionesPeriodo?: ValorJs;
  valorLicenciaPeriodo?: ValorJs;
  valorPrimaPeriodo?: ValorJs;
  pay_vacation?: ValorJs;
  descuentoVacaciones?: ValorJs;
  bonoOcasional?: ValorJs;
  interesesCesantias?: ValorJs;
  // Fondo de solidaridad
  allsalaries?: ValorJs;
  allSolidarityFundBiannual?: ValorJs;
  // Deducciones
  deduccionesRecurrentes?: ValorJs;
  deduccionRecurrente?: ValorJs;
  retencion?: ValorJs;
  retencionIca?: ValorJs;
  deduccionOcasional?: ValorJs;
  /** Número o { suma }. */
  libranza?: ValorJs | { suma?: ValorJs };
  sancionPrivada?: ValorJs;
  sancionPublica?: ValorJs;
  anticiposNegativos?: ValorJs;
}

export interface ResultadoEmpleado {
  salarioDevengado: Decimal;
  sueldoIncapacidadEmpresa: Decimal;
  sueldoIncapacidadEPS: Decimal;
  sueldoIncapacidadARL: Decimal;
  sueldoIncapacidad100: Decimal;
  auxTransporte: Decimal;
  totalExtras: Decimal;
  extraBonus: Decimal;
  totalDevengado: Decimal;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  deduccionesRecurrentes: Decimal;
  totalDeducciones: Decimal;
  pagoNeto: Decimal;
}

const D = (t: string) => Decimal.desdeTexto(t);
const TREINTA = D('30');
const EPS_DOS_TERCIOS = D('0.6667');
/** Tramos del fondo de solidaridad: desde cuántos salarios mínimos, qué tasa. */
const TRAMOS_FSP: Array<[number, string]> = [
  [20, '0.02'],
  [19, '0.018'],
  [18, '0.016'],
  [17, '0.014'],
  [16, '0.012'],
  [4, '0.01'],
];

const suma = (...v: Decimal[]) => v.reduce((a, b) => a.sumar(b), Decimal.CERO);
const minimo = (a: Decimal, b: Decimal) => (a.mayorQue(b) ? b : a);
const maximo = (a: Decimal, b: Decimal) => (a.mayorQue(b) ? a : b);
const mayorOIgual = (a: Decimal, b: Decimal) => !b.mayorQue(a);
const esParcial = (e: EntradaEmpleado) => (e.tipo_contrato ?? '').toLowerCase().includes('parcial');
const esAprendiz = (e: EntradaEmpleado) =>
  igualJs(e.id_contrato, 106) || igualJs(e.id_contrato, 109);

/** calcNetPay: la nómina completa de un empleado. */
export function calcularEmpleado(e: EntradaEmpleado, p: ParametrosCalculo): ResultadoEmpleado {
  const salario = js(e.salary);
  /** `días × salario / 30`, multiplicando primero (sin redondear el salario diario). */
  const porDias = (dias: Decimal) => dias.multiplicar(salario).dividir(TREINTA);
  const sm = js(p.salarioMinimo);

  // calcSumExtras
  const totalExtras = suma(
    entero(e.diurnaTotal),
    entero(e.nocturnaTotal),
    entero(e.dominicalTotal),
    entero(e.dominicalNocturnaTotal),
    entero(e.extraNocturnaTotal),
    entero(e.dominicalExtraTotal),
    entero(e.dominicalExtraNocturnaTotal),
  );

  // calcEarnedSalary: días × salario/30 (los descansos de vacaciones también se pagan) + incapacidad.
  const dias = js(e.diasTrabajados).sumar(js(e.diasDescansoVacaciones));
  let devengado = nrnd(porDias(dias));
  if (esParcial(e) && dias.mayorQue(Decimal.CERO)) {
    devengado = devengado.sumar(
      nrnd(salario.multiplicar(D('30.31')).dividir(D('180'))) /* ((salario/30)×7/6)×4,33 */,
    );
  }
  const diasInc = js(e.disability);
  let incEmp = Decimal.CERO;
  let incEPS = Decimal.CERO;
  let incARL = Decimal.CERO;
  let inc100 = Decimal.CERO;
  if (diasInc.mayorQue(Decimal.CERO)) {
    const tasaEps = mayorOIgual(sm, salario) ? D('1') : EPS_DOS_TERCIOS;
    // `origenIncapacidad === 1` estricto, como nomina2.js: el texto '1' cae en ARL.
    if (
      e.origenIncapacidad === 1 ||
      (e.origenIncapacidad instanceof Decimal && e.origenIncapacidad.toString() === '1')
    ) {
      // Días 1-2 de la empresa solo en el período donde empieza la incapacidad (prórrogas: 0).
      const diasEmp = minimo(
        diasInc,
        e.diasIncapacidadEmpresa === null || e.diasIncapacidadEmpresa === undefined
          ? D('2')
          : entero(e.diasIncapacidadEmpresa),
      );
      incEmp = nrnd(porDias(diasEmp));
      const diasEPS = maximo(diasInc.restar(diasEmp), Decimal.CERO);
      const diasEPS100 = minimo(entero(e.diasIncapacidad100), diasEPS);
      incEPS = nrnd(porDias(diasEPS.restar(diasEPS100).multiplicar(tasaEps)));
      inc100 = nrnd(porDias(diasEPS100));
      devengado = suma(devengado, incEmp, incEPS, inc100);
    } else {
      incARL = nrnd(porDias(diasInc));
      devengado = devengado.sumar(incARL);
    }
  }

  // calcAllowance: auxilio de transporte por los días, hasta el tope de salarios mínimos.
  const diasAux =
    e.customAllowance === null || e.customAllowance === undefined
      ? js(e.diasTrabajados)
      : js(e.customAllowance);
  const tope = sm.multiplicar(js(p.salariosAuxilioTransporte));
  const aux =
    !esAprendiz(e) && mayorOIgual(tope, salario)
      ? js(p.auxilioTransporte).multiplicar(diasAux).dividir(TREINTA)
      : Decimal.CERO;
  const auxTransporte = igualJs(e.notlivefar, 1) ? Decimal.CERO : nrnd(aux);

  // calcExtraBonus
  const extraBonus = suma(
    entero(e.dotacion),
    entero(e.apoyo_sostenimiento),
    entero(e.teletrabajo),
    entero(e.bonificacion),
    entero(e.indemnizacion),
    entero(e.reintegro),
  );

  // calcTotalEarned
  const totalDevengado = suma(
    nrnd(suma(devengado, totalExtras, js(e.bonosRecurrentes), auxTransporte)),
    entero(e.dotacion),
    entero(e.indemnizacion),
    entero(e.anticipos),
    entero(e.apoyo_sostenimiento),
    entero(e.reintegro),
    entero(e.bonificacion),
    entero(e.teletrabajo),
    entero(e.helpPayNs),
    entero(e.helpPay),
    entero(e.primaNs),
    entero(e.viaticos),
    entero(e.viaticosNs),
    entero(e.valorVacacionesPeriodo),
    entero(e.valorLicenciaPeriodo),
    entero(e.valorPrimaPeriodo),
  );

  // Base de salud y pensión: sin auxilio, prima ni vacaciones pagadas, más el descuento de vacaciones.
  const baseSS = totalDevengado
    .restar(auxTransporte)
    .restar(js(e.valorPrimaPeriodo))
    .restar(entero(e.pay_vacation))
    .sumar(js(e.descuentoVacaciones));

  // calcHealth: el pensionado no paga salud, salvo "Descontar salud".
  let salud: Decimal;
  if (igualJs(e.pensionado, 1) && !igualJs(e.pensionado_descuenta_salud, 1)) salud = Decimal.CERO;
  else if (esParcial(e) || esAprendiz(e)) salud = Decimal.CERO;
  else salud = nrnd(baseSS.multiplicar(js(p.tasaSalud)));

  // calcPension
  const pension =
    igualJs(e.id_contrato, 107) || igualJs(e.pensionado, 1) || esAprendiz(e)
      ? Decimal.CERO
      : nrnd(baseSS.multiplicar(js(p.tasaPension)));

  // calcSolidarityFund: quincenal sobre el salario del mes (o el de la fila), a la mitad.
  const quincenal = p.tipoNomina === 2;
  const baseFsp = quincenal
    ? verdadero(e.allsalaries)
      ? js(e.allsalaries)
      : salario
    : totalDevengado;
  const tramo = TRAMOS_FSP.find(([n]) => mayorOIgual(baseFsp, sm.multiplicar(D(String(n)))));
  let fondoSolidaridad = Decimal.CERO;
  if (tramo && !esAprendiz(e)) {
    let fs = baseFsp.multiplicar(D(tramo[1]));
    if (quincenal) fs = fs.dividir(D('2'));
    fondoSolidaridad = nrnd(fs, 1);
  }
  if (e.allSolidarityFundBiannual !== undefined) {
    fondoSolidaridad = fondoSolidaridad.sumar(js(e.allSolidarityFundBiannual));
  }

  // calcTotalDeductions
  const recurrentes = entero(
    verdadero(e.deduccionesRecurrentes) ? e.deduccionesRecurrentes : e.deduccionRecurrente,
  );
  let totalDeducciones = suma(
    pension,
    salud,
    entero(fondoSolidaridad),
    entero(e.retencion),
    recurrentes,
    entero(e.deduccionOcasional),
    entero(e.retencionIca),
  );
  const lib = e.libranza;
  if (verdadero(lib as ValorJs)) {
    const valor =
      typeof lib === 'object' && lib !== null && !(lib instanceof Decimal)
        ? (lib.suma ?? null)
        : lib;
    totalDeducciones = totalDeducciones.sumar(entero(valor));
  }
  for (const v of [e.sancionPrivada, e.sancionPublica, e.anticiposNegativos]) {
    if (verdadero(v)) totalDeducciones = totalDeducciones.sumar(entero(v));
  }

  // calcNetPay: el neto suma el bono ocasional y los intereses de cesantías.
  let devengadoNeto = totalDevengado;
  if (verdadero(e.bonoOcasional)) devengadoNeto = devengadoNeto.sumar(js(e.bonoOcasional));
  if (verdadero(e.interesesCesantias))
    devengadoNeto = devengadoNeto.sumar(js(e.interesesCesantias));
  const pagoNeto = nrnd(devengadoNeto.restar(totalDeducciones));

  return {
    salarioDevengado: devengado,
    sueldoIncapacidadEmpresa: incEmp,
    sueldoIncapacidadEPS: incEPS,
    sueldoIncapacidadARL: incARL,
    sueldoIncapacidad100: inc100,
    auxTransporte,
    totalExtras,
    extraBonus,
    totalDevengado,
    salud,
    pension,
    fondoSolidaridad,
    deduccionesRecurrentes: recurrentes,
    totalDeducciones,
    pagoNeto,
  };
}
