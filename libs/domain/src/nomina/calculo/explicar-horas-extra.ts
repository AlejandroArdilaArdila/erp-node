import { Decimal } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import type { Categoria } from '../recargos/tipos.js';
import { valorar } from '../recargos/valoracion.js';
import { dominicalDentroDeJornada, type JornadaFila } from './horas-extra.js';

/**
 * Cómo se paga cada día de la tabla de horas extra por días y por qué (_heInfoDia, _heExplicarDia y
 * _heVdExplicarFila de custom/nomina/js/nomina2.js, ERP clásico db608bd y f305b31):
 *  - domingo o festivo de descanso: hora completa + recargo;
 *  - domingo o festivo dentro de su jornada: solo el recargo;
 *  - error si usan una columna "Dom." en un día normal o una columna normal en domingo o festivo;
 *  - un día con horas y sin tipo no se cuenta.
 * Función pura: la jornada del día (dominicalJornada con sus motivos) y los festivos los da el
 * servidor; el valor sale de la fórmula única de `recargos/valoracion.ts`.
 */

/** Etiquetas de los tipos (TIPOS_HE de nomina2.js). */
export const ETIQUETAS_HORAS_EXTRA: Record<Categoria, string> = {
  diurna: 'Extra Diurna (HED)',
  extraNocturna: 'Extra Nocturna (HEDN)',
  nocturna: 'Recargo Nocturno (HRN)',
  dominicalExtra: 'Dom./Festivo Extra Diurna',
  dominicalExtraNocturna: 'Dom./Festivo Extra Nocturna',
  dominical: 'Dom./Festivo Diurna',
  dominicalNocturna: 'Dom./Festivo Nocturna',
};

const TIPOS_DOM: readonly Categoria[] = [
  'dominical',
  'dominicalNocturna',
  'dominicalExtra',
  'dominicalExtraNocturna',
];
const TIPOS_DOMINICAL_JORNADA: readonly Categoria[] = ['dominical', 'dominicalNocturna'];
const TIPOS_RECARGO: readonly Categoria[] = ['nocturna'];
const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** La jornada de la fila con los motivos por día (getDominicalesEnJornada). */
export interface JornadaConMotivos extends JornadaFila {
  dominicalJornada?: {
    defecto?: unknown;
    fuente?: string;
    dias?: Record<string, unknown>;
    motivos?: Record<string, string>;
  } | null;
}

export interface InfoDiaHorasExtra {
  /** Domingo o festivo. */
  esDF: boolean;
  esDomingo: boolean;
  nombre: 'domingo' | 'festivo';
  /** El domingo o festivo hace parte de su jornada (se paga solo el recargo). */
  enJornada: boolean;
  motivo: string;
  /** Código del turno del día para la etiqueta ("F"). */
  turno: string;
}

/** _heInfoDia: si el día es domingo o festivo y, si lo es, si hace parte de la jornada y por qué. */
export function infoDiaHorasExtra(
  fila: JornadaConMotivos,
  fecha: string,
  festivos: Festivos,
): InfoDiaHorasExtra {
  const dj = fila.dominicalJornada;
  const esDomingo = new Date(`${fecha}T12:00:00Z`).getUTCDay() === 0;
  const esDF = esDomingo || festivos.esFestivo(fecha) || !!(dj?.dias && fecha in dj.dias);
  const enJornada = esDF ? dominicalDentroDeJornada(fila, fecha) : true;
  let motivo = dj?.motivos?.[fecha] ?? '';
  if (!motivo && esDF) {
    motivo = dj?.fuente ? dj.fuente.charAt(0).toLowerCase() + dj.fuente.slice(1) : '';
  }
  const mt = /turno "([^"\s]+)/.exec(motivo);
  return {
    esDF,
    esDomingo,
    nombre: esDomingo ? 'domingo' : 'festivo',
    enJornada,
    motivo,
    turno: mt?.[1] ?? '',
  };
}

export interface ExplicacionDiaHorasExtra {
  /** error = tipo que no corresponde al día; sin_tipo = el día no se cuenta. */
  nivel: 'ok' | 'error' | 'sin_tipo';
  /** des descanso, jor en jornada, err revisar, nor normal, sin sin tipo (color de la etiqueta). */
  clase: 'des' | 'jor' | 'err' | 'nor' | 'sin';
  corto: string;
  texto: string;
  valor: Decimal | null;
}

/** "$ 1.234" (al peso). */
const pesos = (v: Decimal) =>
  '$ ' +
  v
    .redondear(0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/**
 * _heExplicarDia + el "Sin tipo: no se cuenta" de _heVdExplicarFila. Sin horas no hay explicación.
 * `porcentaje` es el de la empresa para el tipo (valoresHorasExtras).
 */
export function explicarDiaHorasExtra(e: {
  fecha: string;
  horas: Decimal;
  tipo: Categoria | null;
  salario: Decimal;
  horasMes: number;
  porcentaje: Decimal;
  info: InfoDiaHorasExtra;
}): ExplicacionDiaHorasExtra | null {
  if (!e.horas.mayorQue(Decimal.CERO) || !e.fecha) return null;
  const { tipo, info } = e;
  if (!tipo) {
    return {
      nivel: 'sin_tipo',
      clase: 'sin',
      corto: 'Sin tipo: no se cuenta',
      texto: 'Marca un tipo para que estas horas cuenten',
      valor: null,
    };
  }
  const [, mes, dia] = e.fecha.split('-').map(Number);
  const d = dia ?? 0;
  const fecha = `${d} de ${MESES[(mes ?? 1) - 1] ?? ''}`;
  const esDom = TIPOS_DOM.includes(tipo);
  const lbl = ETIQUETAS_HORAS_EXTRA[tipo];
  const horasMes = e.horasMes || 240;
  const dv = e.salario.dividir(Decimal.desdeTexto(String(horasMes)));
  const pct = e.porcentaje.toString();
  const pct100 = e.porcentaje.sumar(Decimal.desdeTexto('100')).toString();
  const h = e.horas.toString();

  if (esDom && !info.esDF) {
    return {
      nivel: 'error',
      clase: 'err',
      corto: `El ${d} no es domingo ni festivo`,
      texto: `El ${fecha} no es domingo ni festivo. Las columnas "Dom." son solo para domingos y festivos: usa Recargo nocturno, Extra diurna o Extra nocturna.`,
      valor: null,
    };
  }
  if (!esDom && info.esDF) {
    return {
      nivel: 'error',
      clase: 'err',
      corto: `El ${d} es ${info.nombre}: usa una columna Dom.`,
      texto: `El ${fecha} es ${info.nombre}: usa una columna "Dom." (Dom. diurna / Dom. nocturna para horas de su jornada, Dom. extra para horas extra).`,
      valor: null,
    };
  }

  const valorDe = (dentro: boolean) =>
    valorar(
      { categoria: tipo, horas: e.horas, porcentaje: e.porcentaje, dentroDeJornada: dentro },
      e.salario,
      horasMes,
    );
  const porque = info.motivo ? ` porque ${info.motivo}` : '';
  const turno = info.turno ? ` (turno ${info.turno})` : '';
  if (TIPOS_DOMINICAL_JORNADA.includes(tipo)) {
    const valor = valorDe(info.enJornada);
    if (info.enJornada) {
      return {
        nivel: 'ok',
        clase: 'jor',
        valor,
        corto: `En jornada${turno} · solo ${pct} % · ${pesos(valor)}`,
        texto: `${lbl}: el ${info.nombre} hace parte de su jornada${porque}. La hora ya está pagada en el salario, se paga solo el recargo del ${pct} %: ${h} h × ${pesos(dv)} × ${pct} % = ${pesos(valor)}.`,
      };
    }
    return {
      nivel: 'ok',
      clase: 'des',
      valor,
      corto: `Descanso${turno} · hora + ${pct} % · ${pesos(valor)}`,
      texto: `${lbl}: el ${info.nombre} es su día de descanso${porque}. Se paga la hora completa más el recargo del ${pct} %: ${h} h × ${pesos(dv)} × ${pct100} % = ${pesos(valor)}.`,
    };
  }
  const valor = valorDe(false);
  if (TIPOS_RECARGO.includes(tipo)) {
    return {
      nivel: 'ok',
      clase: 'nor',
      valor,
      corto: `Solo recargo ${pct} % · ${pesos(valor)}`,
      texto: `${lbl}: hora de su jornada en horario nocturno, se paga solo el recargo del ${pct} %: ${h} h × ${pesos(dv)} × ${pct} % = ${pesos(valor)}.`,
    };
  }
  return {
    nivel: 'ok',
    clase: 'nor',
    valor,
    corto: `Extra · hora + ${pct} % · ${pesos(valor)}`,
    texto: `${lbl}: hora extra, se paga la hora completa más el ${pct} %: ${h} h × ${pesos(dv)} × ${pct100} % = ${pesos(valor)}.`,
  };
}
