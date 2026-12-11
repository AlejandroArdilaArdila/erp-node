import { Decimal } from '@erp/shared';
import type { EntradaEmpleado } from './empleado.js';
import { entero, js, type ValorJs } from './js.js';

/**
 * Novedades del período en la fila del liquidador: recalcularNovedades, reiniciarNovedadesFilas y
 * cargarRecurrentesPeriodo de custom/nomina/js/nomina2.js. Recibe lo que devuelven las consultas del
 * período (ausencias, licencias, vacaciones, prima y recurrentes, por empleado) y deja los días y los
 * valores que después usa `calcularEmpleado`.
 */

/** absenses-dates (NovedadesService.ausenciasPeriodo) de un empleado. */
export interface AusenciasPeriodo {
  dias?: ValorJs;
  diasInasistencia?: ValorJs;
  diasIncapacidad?: ValorJs;
  diasInasistenciaRem?: ValorJs;
  origenIncapacidad?: ValorJs;
  diasIncapacidad100?: ValorJs;
  diasIncapacidadEmpresa?: ValorJs;
}

/** licences-without-salary (NovedadesService.licenciasPeriodo) de un empleado. */
export interface LicenciasPeriodo {
  dias?: ValorJs;
  dias_remunerados?: ValorJs;
  tipo?: ValorJs;
}

/** checkVacations (vacaciones del liquidador) de un empleado. */
export interface VacacionesPeriodo {
  dias?: ValorJs;
  dias_habiles?: ValorJs;
  valor_vacaciones_trabajadas?: ValorJs;
  dias_habiles_anticipados?: ValorJs;
  dias_descanso_anticipados?: ValorJs;
}

/** recurrentes-periodo de un empleado. */
export interface RecurrentesPeriodo {
  bonosRecurrentes?: ValorJs;
  deduccionesRecurrentes?: ValorJs;
}

export interface DatosNovedades {
  /** Mes del período (1–12): la prima solo se paga en junio y diciembre. */
  mes: number;
  ausencias?: AusenciasPeriodo | null;
  licencias?: LicenciasPeriodo | null;
  vacaciones?: VacacionesPeriodo | null;
  /** checkPrimasPeriodo del empleado (prima pendiente del semestre). */
  prima?: ValorJs;
  recurrentes?: RecurrentesPeriodo | null;
}

/** Lo que las novedades dejan en la fila (además de lo que usa `calcularEmpleado`). */
export interface FilaConNovedades extends EntradaEmpleado {
  diasTrabajados: Decimal;
  ausencias: ValorJs;
  inability: ValorJs;
  diasInasistenciaRem: ValorJs;
  licencias: ValorJs;
  diasVacaciones: ValorJs;
  diasVacacionesCal: ValorJs;
  diasVacacionesAnticipadas: Decimal;
  diasDescansoAnticipados: Decimal;
  hasNovedades: boolean;
}

const TREINTA = Decimal.desdeTexto('30');
const minimo = (a: Decimal, b: Decimal) => (a.mayorQue(b) ? b : a);
const maximo = (a: Decimal, b: Decimal) => (a.mayorQue(b) ? a : b);
/** `x ?? 0` de JS. */
const oCero = (x: ValorJs): ValorJs => (x === null || x === undefined ? 0 : x);
/** `Math.round(salario / 30 × días)`, multiplicando primero. */
const porDias = (salario: Decimal, dias: Decimal) =>
  salario.multiplicar(dias).dividir(TREINTA).redondear(0);

/**
 * Aplica las novedades a la fila del empleado.
 * @param diasPeriodo días a pagar del período (diasTrabajados), ya con el ajuste manual de días restado.
 */
export function aplicarNovedades(
  empleado: { salary?: ValorJs; diasPeriodo: ValorJs },
  datos: DatosNovedades,
): FilaConNovedades {
  const salario = js(empleado.salary);
  let dias = js(empleado.diasPeriodo);
  const fila: FilaConNovedades = {
    diasTrabajados: dias,
    ausencias: 0,
    inability: 0,
    disability: 0,
    diasInasistenciaRem: 0,
    origenIncapacidad: 0,
    diasIncapacidad100: 0,
    diasIncapacidadEmpresa: null,
    licencias: 0,
    valorLicenciaPeriodo: 0,
    valorVacacionesPeriodo: 0,
    diasVacaciones: 0,
    diasVacacionesCal: 0,
    diasDescansoVacaciones: 0,
    pay_vacation: 0,
    diasVacacionesAnticipadas: Decimal.CERO,
    diasDescansoAnticipados: Decimal.CERO,
    hasNovedades: false,
    customAllowance: undefined,
  };

  // 1. Inasistencias e incapacidades: restan sus días.
  const a = datos.ausencias;
  if (a) {
    dias = dias.restar(js(a.dias));
    fila.ausencias = js(a.dias);
    fila.inability = oCero(a.diasInasistencia);
    fila.disability = oCero(a.diasIncapacidad);
    fila.diasInasistenciaRem = oCero(a.diasInasistenciaRem);
    fila.origenIncapacidad = oCero(a.origenIncapacidad);
    fila.diasIncapacidad100 = oCero(a.diasIncapacidad100);
    fila.diasIncapacidadEmpresa = oCero(a.diasIncapacidadEmpresa);
    fila.hasNovedades = js(a.dias).mayorQue(Decimal.CERO);
  }

  // 2. Licencias: restan sus días; se pagan los remunerados (tipo 100 = no remunerada).
  const l = datos.licencias;
  if (l) {
    dias = dias.restar(js(l.dias));
    fila.licencias = js(l.dias);
    fila.hasNovedades = js(l.dias).mayorQue(Decimal.CERO);
    const remunerados =
      l.dias_remunerados !== null && l.dias_remunerados !== undefined
        ? js(l.dias_remunerados)
        : js(l.tipo).toString() !== '100'
          ? js(l.dias)
          : Decimal.CERO;
    fila.valorLicenciaPeriodo = porDias(salario, remunerados);
  }

  // 3. Vacaciones: las disfrutadas restan sus días calendario y se pagan por días hábiles (sin lo
  //    anticipado); los domingos y festivos dentro de ellas son descanso remunerado; las trabajadas
  //    (compensadas) solo suman su valor.
  const v = datos.vacaciones;
  if (v) {
    const valorTrab = entero(v.valor_vacaciones_trabajadas);
    const diasHab = js(v.dias_habiles ?? v.dias ?? 0);
    const calDias = js(v.dias);
    const diasRestar = minimo(calDias, maximo(Decimal.CERO, dias));
    const diasAnt = minimo(diasHab, entero(v.dias_habiles_anticipados));
    const valorDisf = porDias(salario, diasHab.restar(diasAnt));
    fila.diasVacacionesAnticipadas = diasAnt;
    fila.pay_vacation = valorTrab;
    fila.valorVacacionesPeriodo = valorDisf.sumar(valorTrab);
    fila.descuentoVacaciones = 0;
    fila.diasVacaciones = v.dias_habiles ?? v.dias ?? 0;
    fila.diasVacacionesCal = calDias;
    const descanso = maximo(Decimal.CERO, diasRestar.restar(diasHab));
    const descansoAnt = minimo(descanso, entero(v.dias_descanso_anticipados));
    fila.diasDescansoAnticipados = descansoAnt;
    fila.diasDescansoVacaciones = descanso.restar(descansoAnt);
    dias = dias.restar(diasRestar);
    fila.customAllowance = maximo(Decimal.CERO, dias);
  }

  // 4. Prima de servicios: solo en junio y diciembre.
  fila.valorPrimaPeriodo = datos.mes === 6 || datos.mes === 12 ? oCero(datos.prima) : 0;

  // 5. Bonos y deducciones recurrentes vigentes en el período.
  const r = datos.recurrentes;
  if (r) {
    fila.bonosRecurrentes = js(r.bonosRecurrentes);
    fila.deduccionesRecurrentes = js(r.deduccionesRecurrentes);
  }

  fila.diasTrabajados = dias;
  return fila;
}

/**
 * checkInteresesCesantias: los intereses de cesantías del año anterior se pagan en el último período
 * de enero (quincena 2, semana 4 o el mes); `parseInt` del valor que devuelve el servidor.
 */
export function interesesCesantiasDelPeriodo(
  tipoNomina: 1 | 2 | 3,
  mes: number,
  periodo: number,
  valor: ValorJs,
): Decimal {
  const ultimo =
    (tipoNomina === 2 && periodo === 2) || (tipoNomina === 1 && periodo === 4) || tipoNomina === 3;
  return mes === 1 && ultimo ? entero(valor) : Decimal.CERO;
}
