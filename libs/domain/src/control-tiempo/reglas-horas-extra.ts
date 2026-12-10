/**
 * Reglas de las horas extra de "Mi jornada" (integrostime: registrarHoraExtra,
 * actualizarHoraExtra, getSalidasTardiasSinJustificar y libsIntegros/php/horas_turnos.lib.php),
 * sin base de datos. Fechas y horas como texto local.
 */

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const segundos = (fechaHora: string) => Date.parse(`${fechaHora.replace(' ', 'T')}Z`) / 1000;
const minutosDe = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
const dos = (n: number) => String(n).padStart(2, '0');
const horaDe = (s: number) => new Date(s * 1000).toISOString().slice(11, 16);

/** Horas manuales que registró el coordinador en Turnos para un día (horas_manual_inicio/fin). */
export interface HorasManuales {
  /** Día de la celda de Turnos ('Y-m-d'). */
  fecha: string;
  inicio: string;
  fin: string;
}

/** Salida tardía que el empleado todavía no justificó. */
export interface SalidaTardia {
  fecha: string;
  horaDesde: string;
  horaHasta: string;
  motivoAlerta: string;
}

/**
 * Error del rango de una solicitud (hora válida, hasta después de desde y actividad), o null.
 * `actividad` ya en texto plano.
 */
export function errorRango(desde: string, hasta: string, actividad: string): string | null {
  if (!HORA.test(desde) || !HORA.test(hasta)) return 'Hora inválida.';
  if (hasta <= desde) return 'La hora "hasta" debe ser posterior a la hora "desde".';
  if (actividad.trim() === '') return 'Debes indicar la actividad realizada.';
  return null;
}

/**
 * Error si el rango se cruza con lo trabajado ese día (de la última entrada a la última salida),
 * o null. Sin entrada y salida, el mensaje que corresponda.
 */
export function errorCruceConJornada(
  desde: string,
  hasta: string,
  entrada: string | null,
  salida: string | null,
  sinMarcas: string,
): string | null {
  if (!entrada || !salida) return sinMarcas;
  const e = entrada.slice(11, 16);
  const s = salida.slice(11, 16);
  if (desde < s && e < hasta) {
    return `El rango indicado se cruza con tu horario trabajado ese día (${e} - ${s}).`;
  }
  return null;
}

/** [inicio, fin) en minutos; un fin igual o anterior al inicio pasa al día siguiente. */
function rango(inicio: string, fin: string): [number, number] {
  const a = minutosDe(inicio);
  const b = minutosDe(fin);
  return [a, b <= a ? b + 1440 : b];
}

/**
 * Salida tardía pendiente a partir de la marcación de salida con alerta: desde la hora pactada
 * (la del final del motivo) hasta la salida real. Las horas manuales de Turnos la recortan (si
 * terminan entre la hora pactada y la salida) o la anulan (si la salida cae dentro de ellas).
 */
export function salidaTardia(
  fechaHoraSalida: string,
  motivoAlerta: string,
  manuales: readonly HorasManuales[],
): SalidaTardia | null {
  const m = /\((\d{2}:\d{2})\)\s*$/.exec(motivoAlerta);
  if (!m) return null;
  const fecha = fechaHoraSalida.slice(0, 10);
  const salida = segundos(fechaHoraSalida);
  let desde = segundos(`${fecha} ${m[1]}:00`);
  for (const h of manuales) {
    const [a, b] = rango(h.inicio, h.fin);
    const base = segundos(`${h.fecha} 00:00:00`);
    const inicio = base + a * 60;
    const fin = base + b * 60;
    if (inicio <= salida && salida <= fin) return null;
    if (fin > desde && fin < salida) desde = fin;
  }
  return {
    fecha,
    horaDesde: horaDe(desde),
    horaHasta: fechaHoraSalida.slice(11, 16),
    motivoAlerta,
  };
}

/** Horas (2 decimales) de un rango 'HH:MM[:SS]' del mismo día. */
export function horasDelRango(desde: string, hasta: string): number {
  return Math.round(((minutosDe(hasta) - minutosDe(desde)) / 60) * 100) / 100;
}

/** Texto plano de la actividad a HTML como el del editor (escapado, saltos en <br>). */
export function actividadAHtml(texto: string): string {
  return texto
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\r\n|\r|\n/g, '<br>');
}

/** 'Y-m-d' de hace `dias` días. */
export function haceDias(hoy: string, dias: number): string {
  const d = new Date(Date.parse(`${hoy}T00:00:00Z`) - dias * 86_400_000);
  return `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}`;
}

/** 'Y-m-d' de `dias` días después. */
export function enDias(hoy: string, dias: number): string {
  return haceDias(hoy, -dias);
}
