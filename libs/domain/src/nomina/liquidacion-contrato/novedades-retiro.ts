import { Decimal } from '@erp/shared';
import { diasEntre, fechaMayor, fechaMenor, masDias } from '../comun/fechas.js';
import {
  aPesos,
  CERO,
  dec,
  maximo,
  minimo,
  mayorOIgual,
  TREINTA,
} from '../prestaciones/redondeo.js';

/**
 * Novedades del período sin pagar de la liquidación de contrato (`_novedadesLiquidacionContrato`
 * de api_nomina), con el mismo criterio de pago que la nómina:
 *
 * - Incapacidad: descuenta los días del sueldo y se paga aparte. Común: días 1-2 al 100 %
 *   (empresa), 3-90 al 66,67 % (100 % si gana el mínimo), 91+ al 50 %. Laboral o accidente: 100 %.
 *   `pago_completo`: la empresa paga el 100 %.
 * - Licencia remunerada (todo tipo distinto de 100): descuenta los días y se paga a salario / 30.
 * - Licencia no remunerada, inasistencia no remunerada o suspensión: solo descuenta.
 * - Vacaciones disfrutadas: descuentan sus días hábiles (se pagan en Vacaciones).
 * - Permiso remunerado: no descuenta (informativo).
 *
 * Las fechas de regreso (fechaFin, fecha_vuelta, fecha_fin, vuelve_vacaciones) son exclusivas.
 * El valor de la incapacidad queda aquí porque prestaciones/ no la modela todavía (pendiente de
 * moverla allá cuando se porte la nómina electrónica, que usa la misma tabla de pago).
 */

export interface IncapacidadPeriodo {
  dias: number;
  desde: string;
  regreso: string;
  /** 1 común, 2 enfermedad laboral, 3 accidente de trabajo. */
  origen: number;
  pagoCompleto: boolean;
}

export interface LicenciaPeriodo {
  diasTomados: number;
  desde: string;
  regreso: string;
  /** fk_object de llx_c_licencias; 100 = no remunerada. */
  tipo: number;
  etiqueta: string | null;
}

export interface InasistenciaPeriodo {
  dias: number;
  desde: string;
  regreso: string;
  remunerado: boolean;
  suspendido: boolean;
  concepto: string | null;
}

export interface VacacionPeriodo {
  dias: Decimal;
  desde: string;
  regreso: string;
}

export interface DetalleNovedad {
  tipo: string;
  desde: string;
  hasta: string;
  dias: string;
  efecto: 'paga' | 'descuenta' | 'informativo';
  valor: string;
  nota: string;
}

export interface NovedadesRetiro {
  diasDescuento: Decimal;
  valorIncapacidades: Decimal;
  valorLicencias: Decimal;
  /** Licencias no remuneradas y suspensiones (novedad SLN de la PILA). */
  diasSln: Decimal;
  detalle: DetalleNovedad[];
}

/** Licencia no remunerada en llx_c_licencias. */
export const LICENCIA_NO_REMUNERADA = 100;
/** Tasa de la EPS desde el día 3 de una incapacidad común (salario mayor al mínimo). */
export const TASA_INCAPACIDAD_EPS = Decimal.desdeTexto('0.6667');
const MEDIO = Decimal.desdeTexto('0.5');
const DOS = Decimal.desdeTexto('2');
const NOVENTA = Decimal.desdeTexto('90');

const ORIGENES: Record<number, string> = {
  1: 'enfermedad común',
  2: 'enfermedad laboral',
  3: 'accidente de trabajo',
};

interface Cruce {
  inicio: string;
  fin: string;
  /** Días calendario dentro del período. */
  dias: number;
  /** Días calendario de toda la novedad (mínimo 1). */
  diasNovedad: number;
  /** La novedad cabe entera en el período. */
  completa: boolean;
  desde: string;
}

/** Cruce de [desde, regreso) con el período [inicio, fin]; null si no se tocan. */
export function cruce(desde: string, regreso: string, inicio: string, fin: string): Cruce | null {
  const ultimo = masDias(regreso, -1);
  const ie = fechaMayor(desde, inicio);
  const fe = fechaMenor(ultimo, fin);
  if (ie > fe) return null;
  return {
    inicio: ie,
    fin: fe,
    dias: diasEntre(ie, fe) + 1,
    diasNovedad: Math.max(1, diasEntre(desde, ultimo) + 1),
    completa: desde >= inicio && ultimo <= fin,
    desde,
  };
}

const r2 = (v: Decimal) => v.redondear(2);
const proporcional = (c: Cruce, total: Decimal) =>
  r2(dec(c.dias).multiplicar(total).dividir(dec(c.diasNovedad)));

/**
 * Valor de los días de incapacidad común que caen en el período, partiendo del día de la
 * incapacidad en que arranca (`offset`): días 1-2 empresa al 100 %, 3-90 EPS a `tasaEps`, 91+ al 50 %.
 */
export function valorIncapacidadComun(
  dias: Decimal,
  offset: Decimal,
  valorDia: Decimal,
  tasaEps: Decimal,
): Decimal {
  const fin = offset.sumar(dias);
  const empresa = maximo(CERO, minimo(dias, DOS.restar(offset)));
  const eps = maximo(CERO, minimo(fin, NOVENTA).restar(maximo(offset, DOS)));
  const mitad = maximo(CERO, fin.restar(maximo(offset, NOVENTA)));
  return empresa
    .multiplicar(valorDia)
    .sumar(eps.multiplicar(valorDia).multiplicar(tasaEps))
    .sumar(mitad.multiplicar(valorDia).multiplicar(MEDIO));
}

export function novedadesRetiro(entrada: {
  inicio: string;
  fin: string;
  salario: Decimal;
  smmlv: Decimal;
  incapacidades: readonly IncapacidadPeriodo[];
  licencias: readonly LicenciaPeriodo[];
  inasistencias: readonly InasistenciaPeriodo[];
  vacaciones: readonly VacacionPeriodo[];
}): NovedadesRetiro {
  const { inicio, fin } = entrada;
  const valorDia = entrada.salario.dividir(TREINTA);
  const tasaEps = mayorOIgual(entrada.smmlv, entrada.salario)
    ? Decimal.desdeTexto('1')
    : TASA_INCAPACIDAD_EPS;
  let diasDescuento = CERO;
  let valorIncapacidades = CERO;
  let valorLicencias = CERO;
  let diasSln = CERO;
  const detalle: DetalleNovedad[] = [];
  const agregar = (
    tipo: string,
    c: Cruce,
    dias: Decimal,
    efecto: DetalleNovedad['efecto'],
    valor: Decimal,
    nota: string,
  ) =>
    detalle.push({
      tipo,
      desde: c.inicio,
      hasta: c.fin,
      dias: r2(dias).toString(),
      efecto,
      valor: aPesos(valor).toString(),
      nota,
    });

  for (const o of entrada.incapacidades) {
    const c = cruce(o.desde, o.regreso, inicio, fin);
    if (!c) continue;
    const total = dec(o.dias > 0 ? o.dias : c.diasNovedad);
    const dias = c.completa ? total : proporcional(c, total);
    const offset = r2(
      dec(diasEntre(c.desde, c.inicio)).multiplicar(total).dividir(dec(c.diasNovedad)),
    );
    const origen = o.origen || 1;
    let valor: Decimal;
    let nota: string;
    if (origen === 2 || origen === 3) {
      valor = dias.multiplicar(valorDia);
      nota = 'ARL al 100 %';
    } else if (o.pagoCompleto) {
      valor = dias.multiplicar(valorDia);
      nota = 'La empresa paga el 100 %';
    } else {
      valor = valorIncapacidadComun(dias, offset, valorDia, tasaEps);
      const pasa90 = offset.sumar(dias).mayorQue(NOVENTA);
      nota =
        'Días 1-2 empresa 100 %, desde el 3 EPS ' +
        (tasaEps.toString() === '1' ? '100 % (salario mínimo)' : '66,67 %') +
        (pasa90 ? ', desde el 91 al 50 %' : '');
    }
    diasDescuento = diasDescuento.sumar(dias);
    valorIncapacidades = valorIncapacidades.sumar(valor);
    agregar(`Incapacidad · ${ORIGENES[origen] ?? 'sin origen'}`, c, dias, 'paga', valor, nota);
  }

  for (const o of entrada.licencias) {
    const c = cruce(o.desde, o.regreso, inicio, fin);
    if (!c) continue;
    const total = o.diasTomados > 0 ? o.diasTomados : c.diasNovedad;
    const dias = dec(c.completa ? total : Math.min(total, c.dias));
    const remunerada = o.tipo !== LICENCIA_NO_REMUNERADA;
    const valor = remunerada ? dias.multiplicar(valorDia) : CERO;
    diasDescuento = diasDescuento.sumar(dias);
    valorLicencias = valorLicencias.sumar(valor);
    if (!remunerada) diasSln = diasSln.sumar(dias);
    agregar(
      o.etiqueta || 'Licencia',
      c,
      dias,
      remunerada ? 'paga' : 'descuenta',
      valor,
      remunerada ? 'Se paga a salario ÷ 30 por día' : 'Descuenta los días del sueldo y del auxilio',
    );
  }

  for (const o of entrada.inasistencias) {
    const c = cruce(o.desde, o.regreso, inicio, fin);
    if (!c) continue;
    if (o.remunerado && !o.suspendido) {
      const total = o.dias > 0 ? o.dias : c.dias;
      agregar(
        'Permiso remunerado',
        c,
        dec(c.completa ? total : Math.min(total, c.dias)),
        'informativo',
        CERO,
        'Se paga con el sueldo, no descuenta',
      );
      continue;
    }
    const dias = dec(c.dias);
    diasDescuento = diasDescuento.sumar(dias);
    if (o.suspendido) diasSln = diasSln.sumar(dias);
    agregar(
      o.suspendido ? 'Suspensión' : 'Inasistencia no remunerada',
      c,
      dias,
      'descuenta',
      CERO,
      `${o.concepto ? `${o.concepto}. ` : ''}Descuenta los días del sueldo y del auxilio`,
    );
  }

  for (const o of entrada.vacaciones) {
    const c = cruce(o.desde, o.regreso, inicio, fin);
    if (!c) continue;
    const dias = c.completa ? o.dias : proporcional(c, o.dias);
    diasDescuento = diasDescuento.sumar(dias);
    agregar(
      'Vacaciones disfrutadas',
      c,
      dias,
      'descuenta',
      CERO,
      'Se pagan en Vacaciones; descuentan del sueldo sus días hábiles',
    );
  }

  return {
    diasDescuento: r2(diasDescuento),
    valorIncapacidades,
    valorLicencias,
    diasSln,
    detalle,
  };
}
