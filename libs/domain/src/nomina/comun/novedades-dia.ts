import type { Festivos } from './calendario.js';
import { fechasEntre, masDias } from './fechas.js';
import {
  type JornadaEmpleado,
  reglaDiaLaborable,
  type TurnosDelEmpleado,
} from './jornada-laboral.js';

/**
 * Qué pasó cada día del período con cada empleado (getPeriodDayBreakdown de empleados.class.php):
 * la única implementación, que usan el desglose del liquidador ("Días trabajados") y los recargos de
 * Turnos (un día con novedad no se paga como trabajado).
 */

export type NovedadDia =
  | 'permiso_remunerado'
  | 'inasistencia'
  | 'incapacidad'
  | 'vacaciones'
  | 'vacaciones_trabajadas'
  | 'licencia';

export type TipoDiaDesglose = 'trabajado' | 'descanso' | NovedadDia;

/** Novedades que hacen que un día no cuente como trabajado (vacaciones trabajadas sí cuentan). */
const NO_TRABAJADOS: ReadonlySet<string> = new Set([
  'vacaciones',
  'incapacidad',
  'licencia',
  'inasistencia',
  'permiso_remunerado',
]);

/** Una novedad con sus fechas AAAA-MM-DD tal como están en la tabla. */
export interface NovedadRango {
  idUsuario: number;
  inicio: string;
  /** Inasistencias, incapacidades y licencias: día de regreso (exclusivo). Vacaciones: último día. */
  fin: string;
}

/** Novedades que tocan un período, de todos los empleados pedidos. */
export interface NovedadesPeriodo {
  inasistencias: Array<NovedadRango & { remunerado: boolean; suspendido: boolean }>;
  incapacidades: NovedadRango[];
  vacaciones: Array<NovedadRango & { trabajadas: boolean }>;
  licencias: NovedadRango[];
}

export const SIN_NOVEDADES: NovedadesPeriodo = {
  inasistencias: [],
  incapacidades: [],
  vacaciones: [],
  licencias: [],
};

const clave = (idUsuario: number, fecha: string) => `${idUsuario}|${fecha}`;

/**
 * Novedad de cada día del período. Cada bloque pisa al anterior, de menor a mayor prioridad:
 * inasistencia / permiso remunerado < incapacidad < vacaciones < licencia (una licencia dentro de
 * unas vacaciones las suspende).
 */
export class NovedadesPorDia {
  private readonly dias = new Map<string, NovedadDia>();

  constructor(n: NovedadesPeriodo, inicio: string, fin: string) {
    const marcar = (id: number, desde: string, hasta: string, tipo: NovedadDia) => {
      const ini = desde > inicio ? desde : inicio;
      const fi = hasta < fin ? hasta : fin;
      for (let f = ini; f <= fi; f = masDias(f, 1)) this.dias.set(clave(id, f), tipo);
    };
    for (const x of n.inasistencias) {
      const tipo = x.remunerado && !x.suspendido ? 'permiso_remunerado' : 'inasistencia';
      marcar(x.idUsuario, x.inicio, masDias(x.fin, -1), tipo);
    }
    for (const x of n.incapacidades)
      marcar(x.idUsuario, x.inicio, masDias(x.fin, -1), 'incapacidad');
    for (const x of n.vacaciones) {
      marcar(x.idUsuario, x.inicio, x.fin, x.trabajadas ? 'vacaciones_trabajadas' : 'vacaciones');
    }
    for (const x of n.licencias) marcar(x.idUsuario, x.inicio, masDias(x.fin, -1), 'licencia');
  }

  novedad(idUsuario: number, fecha: string): NovedadDia | null {
    return this.dias.get(clave(idUsuario, fecha)) ?? null;
  }

  /** ¿Ese día no se trabaja por una novedad? (vacaciones trabajadas sí se trabajan). */
  noTrabajado(idUsuario: number, fecha: string): boolean {
    return NO_TRABAJADOS.has(this.novedad(idUsuario, fecha) ?? '');
  }
}

/**
 * Desglose día a día de cada empleado en el período, para el mini-calendario de "Días
 * trabajados": la novedad del día o, si no hay, trabajado / descanso según su jornada (y su turno
 * si es rotativo).
 */
export function desglosePeriodo(entrada: {
  usuarios: readonly number[];
  inicio: string;
  fin: string;
  jornadas: ReadonlyMap<number, JornadaEmpleado>;
  /** Turnos de los rotativos (sin los días pintados por una novedad). */
  turnos: ReadonlyMap<number, TurnosDelEmpleado>;
  festivos: Festivos;
  novedades: NovedadesPeriodo;
}): Record<number, Record<string, TipoDiaDesglose>> {
  const { inicio, fin } = entrada;
  const porDia = new NovedadesPorDia(entrada.novedades, inicio, fin);
  const dias = fechasEntre(inicio, fin);
  const out: Record<number, Record<string, TipoDiaDesglose>> = {};
  for (const u of entrada.usuarios) {
    const jornada = entrada.jornadas.get(u) ?? null;
    const turnos = jornada?.esRotativo ? entrada.turnos.get(u) : undefined;
    const laborable = reglaDiaLaborable(jornada, entrada.festivos, turnos);
    const fila: Record<string, TipoDiaDesglose> = {};
    for (const d of dias)
      fila[d] = porDia.novedad(u, d) ?? (laborable(d) ? 'trabajado' : 'descanso');
    out[u] = fila;
  }
  return out;
}
