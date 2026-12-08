import type { Festivos } from './calendario.js';
import { diaSemana, masDias } from './fechas.js';

/**
 * Qué días trabaja un empleado según su jornada (llx_user_extrafields) y, si es rotativo, según su
 * turno de ese día. Es la regla única de nómina: la usan novedades (fechas de regreso y días
 * hábiles), el desglose de días de la liquidación y turnos.
 */

/** Jornada del empleado (user_extrafields). semana_habil / dia_descanso pueden no estar. */
export interface JornadaEmpleado {
  /** 1 L-S, 2 L-V, 3 L-D con descanso fijo, 4 completa (trabaja festivos), 5 completa sin festivos. */
  semanaHabil: number | null;
  /** 0 domingo … 6 sábado (solo cuenta con semana_habil 3). */
  diaDescanso: number | null;
  esRotativo: boolean;
}

/** Turno laborable o no de cada día de un empleado (getEsLaborableEnRango). */
export type TurnosDelEmpleado = ReadonlyMap<string, boolean>;

/** Día hábil por defecto: ni domingo ni festivo (isBusinessDay). */
export function esDiaHabil(f: string, festivos: Festivos): boolean {
  return diaSemana(f) !== 0 && !festivos.esFestivo(f);
}

/** Días hábiles por defecto entre dos fechas, ambas incluidas (countBusinessDaysInRange). */
export function diasHabiles(desde: string, hasta: string, festivos: Festivos): number {
  let n = 0;
  for (let d = desde; d <= hasta; d = masDias(d, 1)) if (esDiaHabil(d, festivos)) n++;
  return n;
}

/**
 * Regla de día laborable de un empleado (_reglaDiaLaborable de vacaciones, igual a
 * !esDiaDescansoJornada de empleados.class.php): semana_habil 1 L-S, 2 L-V, 3 L-D con día de
 * descanso, 4 todos los días (sin festivos de descanso), 5 todos menos festivos. Si `turnos` trae el
 * día (rotativos), gana el turno. Sin jornada configurada: domingo y festivo no son laborables.
 */
export function reglaDiaLaborable(
  jornada: JornadaEmpleado | null,
  festivos: Festivos,
  turnos: TurnosDelEmpleado = new Map(),
): (f: string) => boolean {
  const porDefecto = (f: string) => esDiaHabil(f, festivos);
  if (!jornada) return porDefecto;
  if (!jornada.esRotativo && jornada.semanaHabil === null && jornada.diaDescanso === null) {
    return porDefecto;
  }
  const semana = jornada.semanaHabil ?? 1;
  const descanso = jornada.diaDescanso;
  return (f) => {
    const turno = turnos.get(f);
    if (turno !== undefined) return turno;
    const dow = diaSemana(f);
    if (semana === 4) return true;
    if (festivos.esFestivo(f)) return false;
    if (semana === 5) return true;
    if (semana === 3 && descanso !== null) return dow !== descanso;
    if (dow === 0) return false;
    if (semana === 2 && dow === 6) return false;
    return true;
  };
}
