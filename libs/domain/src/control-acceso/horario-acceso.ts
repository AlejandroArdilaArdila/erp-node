/**
 * Reglas puras del horario de acceso de un usuario (integrosac: IntegraAccessControlSchedule::
 * checkAccess, getCurrentSegmentEnd, getNextWindow y _validateSeg). Horas 'HH:MM' en hora local;
 * '24:00' es medianoche y encadena con la franja del día siguiente que empieza a las 00:00.
 */
import { DIAS_SEMANA, horaValida } from './perfiles-horario.js';

export interface FranjaAcceso {
  /** 0 = domingo … 6 = sábado. */
  dia: number;
  inicio: string;
  fin: string;
}

export interface VentanaAcceso {
  dia: string;
  inicio: string;
  fin: string;
  /** 0 = hoy. */
  enDias: number;
}

export interface EstadoHorario {
  dentro: boolean;
  /** Cuándo termina la franja en curso (encadenando medianoches), o null si está fuera. */
  termina: Date | null;
  proxima: VentanaAcceso | null;
}

const dos = (x: number) => String(x).padStart(2, '0');
const horaDe = (d: Date) => `${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`;
const conSegundos = (h: string) => (h.length === 5 ? `${h}:00` : h);
const delDia = (franjas: FranjaAcceso[], dia: number) =>
  franjas.filter((f) => f.dia === dia).sort((a, b) => a.inicio.localeCompare(b.inicio));

/** Fecha local de `base` + `dias` a la hora 'HH:MM' ('24:00' = 00:00 del día siguiente). */
function enFecha(base: Date, dias: number, hora: string): Date {
  const [h, m] = [Number(hora.slice(0, 2)), Number(hora.slice(3, 5))];
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + dias, h, m, 0, 0);
}

/**
 * Si `ahora` cae dentro de una franja, hasta cuándo puede seguir (sin corte a medianoche si el
 * día siguiente sigue desde las 00:00, máximo una semana) y la próxima ventana si está fuera.
 * Corrige el ERP clásico, que tomaba "ahora" de la hora de la base (UTC en este servidor) y
 * dejaba entrar o bloqueaba cinco horas corrido.
 */
export function estadoHorario(franjas: FranjaAcceso[], ahora: Date): EstadoHorario {
  const hoy = ahora.getDay();
  const hora = horaDe(ahora);
  const actual = delDia(franjas, hoy).find(
    (f) => hora >= conSegundos(f.inicio) && hora < conSegundos(f.fin),
  );
  if (actual) {
    let fin = actual.fin;
    let dias = 0;
    while (fin === '24:00' && dias < 6) {
      const sigue = delDia(franjas, (hoy + dias + 1) % 7).find((f) => f.inicio === '00:00');
      if (!sigue) break;
      fin = sigue.fin;
      dias++;
    }
    return { dentro: true, termina: enFecha(ahora, dias, fin), proxima: null };
  }
  // Hasta 7 días: si solo tiene acceso hoy y ya pasó, el próximo es el mismo día de la otra semana.
  for (let d = 0; d <= 7; d++) {
    const dia = (hoy + d) % 7;
    const f = delDia(franjas, dia).find((x) => d > 0 || conSegundos(x.inicio) > hora);
    if (f) {
      return {
        dentro: false,
        termina: null,
        proxima: { dia: DIAS_SEMANA[dia] ?? '', inicio: f.inicio, fin: f.fin, enDias: d },
      };
    }
  }
  return { dentro: false, termina: null, proxima: null };
}

export interface FranjasUsuarioEntrada {
  dias: number[];
  franjas: Array<{ inicio: string; fin: string }>;
}

/**
 * Franjas propias de uno o varios días (sin marcaciones): cada una con inicio antes del fin
 * ('24:00' vale como fin) y sin cruzarse entre sí. El ERP clásico solo revisaba inicio < fin
 * y dejaba franjas encimadas.
 */
export function revisarFranjasUsuario(
  d: FranjasUsuarioEntrada,
):
  | { ok: true; dias: number[]; franjas: Array<{ inicio: string; fin: string }> }
  | { ok: false; error: string } {
  const dias = [...new Set(d.dias)].sort((a, b) => a - b);
  if (dias.length === 0) return { ok: false, error: 'Elija al menos un día.' };
  if (dias.some((x) => !(x in DIAS_SEMANA))) return { ok: false, error: 'Día no válido.' };
  if (d.franjas.length === 0) return { ok: false, error: 'Agregue al menos una franja.' };
  if (d.franjas.length > 6) return { ok: false, error: 'Máximo 6 franjas por día.' };
  const franjas = [...d.franjas].sort((a, b) => a.inicio.localeCompare(b.inicio));
  for (const f of franjas) {
    if (!horaValida(f.inicio) || !(horaValida(f.fin) || f.fin === '24:00')) {
      return { ok: false, error: 'Escriba las horas como HH:MM.' };
    }
    if (f.inicio >= f.fin) {
      return { ok: false, error: `La franja ${f.inicio}–${f.fin} termina antes de empezar.` };
    }
  }
  for (let i = 1; i < franjas.length; i++) {
    const a = franjas[i - 1];
    const b = franjas[i];
    if (b.inicio < a.fin) {
      return {
        ok: false,
        error: `Las franjas ${a.inicio}–${a.fin} y ${b.inicio}–${b.fin} se cruzan.`,
      };
    }
  }
  return { ok: true, dias, franjas };
}
