import type { Franja, SemanaUsuario } from './jornada.repositorio.js';

/**
 * Reglas puras de la jornada horaria (custom/nomina/class/nomina_jornada.class.php): días
 * permitidos según la semana hábil, la configuración que muestra la pantalla y los eventos del
 * calendario.
 */

/** Días permitidos por semana_habil (0 = domingo … 6 = sábado), NominaJornada::ALLOWED_DAYS. */
const DIAS_SEMANA_HABIL: Record<number, number[]> = {
  1: [1, 2, 3, 4, 5, 6], // lunes a sábado
  2: [1, 2, 3, 4, 5], // lunes a viernes
  3: [0, 1, 2, 3, 4, 5, 6], // lunes a domingo menos el día de descanso
  4: [0, 1, 2, 3, 4, 5, 6], // completa sin festivos
  5: [0, 1, 2, 3, 4, 5, 6], // completa con festivos
};
const LUNES_A_VIERNES = [1, 2, 3, 4, 5];

const ETIQUETAS_SEMANA: Record<number, string> = {
  1: 'Lunes a Sábados',
  2: 'Lunes a Viernes',
  3: 'Lunes a Domingos (día de descanso fijo)',
  4: 'Jornada completa sin festivos',
  5: 'Jornada completa con festivos',
};
const NOMBRES_DIA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

/**
 * getAllowedDays: sin fila de campos adicionales, lunes a viernes; semana_habil vacía cuenta como 1
 * (lunes a sábado, el `?? 1` del PHP); con 3 se quita el día de descanso.
 */
export function diasPermitidos(semana: SemanaUsuario | null): number[] {
  if (!semana) return LUNES_A_VIERNES;
  const sh = semana.semanaHabil ?? 1;
  const dias = DIAS_SEMANA_HABIL[sh] ?? LUNES_A_VIERNES;
  if (sh === 3 && semana.diaDescanso !== null && semana.diaDescanso >= 0) {
    return dias.filter((d) => d !== semana.diaDescanso);
  }
  return dias;
}

export interface ConfiguracionSemana {
  semana_habil: number | null;
  semana_habil_label: string;
  dia_descanso: number | null;
  dia_descanso_label: string | null;
}

/** getScheduleConfig. */
export function configuracionSemana(semana: SemanaUsuario | null): ConfiguracionSemana {
  if (!semana) {
    return {
      semana_habil: null,
      semana_habil_label: 'No configurada',
      dia_descanso: null,
      dia_descanso_label: null,
    };
  }
  const sh = semana.semanaHabil;
  const dd = semana.diaDescanso;
  return {
    semana_habil: sh,
    semana_habil_label: sh === null ? 'No configurada' : (ETIQUETAS_SEMANA[sh] ?? 'Desconocida'),
    dia_descanso: dd,
    dia_descanso_label: sh === 3 && dd !== null ? (NOMBRES_DIA[dd] ?? null) : null,
  };
}

export interface EventoCalendario {
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  color: string;
  title: string;
  extendedProps: { rowid: number } | { esDescanso: true };
}

const COLOR_PERFIL = '#185FA5';
const COLOR_PROPIA = '#1D9E75';
const COLOR_DESCANSO = '#f57f17';

/**
 * buildFCEvents: una franja por evento y, entre dos franjas seguidas del mismo día con un hueco, el
 * evento del almuerzo (solo visual: `esDescanso`, no cuenta como trabajo).
 */
export function eventosCalendario(franjas: Franja[], dePerfil: boolean): EventoCalendario[] {
  const color = dePerfil ? COLOR_PERFIL : COLOR_PROPIA;
  const eventos: EventoCalendario[] = franjas.map((f) => ({
    daysOfWeek: [f.dia],
    startTime: f.inicio,
    endTime: f.fin,
    color,
    title: `${f.inicio} – ${f.fin}`,
    extendedProps: { rowid: f.id },
  }));
  const porDia = new Map<number, Franja[]>();
  for (const f of franjas) porDia.set(f.dia, [...(porDia.get(f.dia) ?? []), f]);
  for (const [dia, lista] of porDia) {
    const orden = [...lista].sort((a, b) =>
      a.inicio < b.inicio ? -1 : a.inicio > b.inicio ? 1 : 0,
    );
    for (let i = 0; i < orden.length - 1; i++) {
      const fin = orden[i].fin;
      const sigue = orden[i + 1].inicio;
      if (fin < sigue) {
        eventos.push({
          daysOfWeek: [dia],
          startTime: fin,
          endTime: sigue,
          color: COLOR_DESCANSO,
          title: `Almuerzo ${fin} – ${sigue}`,
          extendedProps: { esDescanso: true },
        });
      }
    }
  }
  return eventos;
}
