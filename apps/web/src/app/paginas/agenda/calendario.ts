/** Cálculos del calendario de la agenda, con fechas «AAAA-MM-DD» en la hora local. */

export type VistaCalendario = 'mes' | 'semana' | 'dia' | 'lista';

const dos = (n: number) => String(n).padStart(2, '0');

export function iso(d: Date): string {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

export function fecha(texto: string): Date {
  const [a, m, d] = texto.slice(0, 10).split('-').map(Number);
  return new Date(a ?? 1970, (m ?? 1) - 1, d ?? 1);
}

export function sumarDias(texto: string, dias: number): string {
  const d = fecha(texto);
  d.setDate(d.getDate() + dias);
  return iso(d);
}

/** Lunes de la semana del día. */
export function inicioSemana(texto: string): string {
  const d = fecha(texto);
  return sumarDias(texto, -((d.getDay() + 6) % 7));
}

export function inicioMes(texto: string): string {
  return `${texto.slice(0, 7)}-01`;
}

export function finMes(texto: string): string {
  const d = fecha(inicioMes(texto));
  return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** Semanas (de lunes a domingo) que muestra el mes: de 4 a 6. */
export function semanasMes(texto: string): string[][] {
  const semanas: string[][] = [];
  let dia = inicioSemana(inicioMes(texto));
  const ultimo = finMes(texto);
  while (dia <= ultimo) {
    semanas.push(Array.from({ length: 7 }, (_, i) => sumarDias(dia, i)));
    dia = sumarDias(dia, 7);
  }
  return semanas;
}

/** Rango de días (incluidos) que consulta cada vista. */
export function rangoVista(
  vista: VistaCalendario,
  texto: string,
): { desde: string; hasta: string } {
  if (vista === 'dia') return { desde: texto, hasta: texto };
  if (vista === 'semana') {
    const lunes = inicioSemana(texto);
    return { desde: lunes, hasta: sumarDias(lunes, 6) };
  }
  if (vista === 'lista') return { desde: inicioMes(texto), hasta: finMes(texto) };
  const semanas = semanasMes(texto);
  return { desde: semanas[0]?.[0] ?? texto, hasta: semanas.at(-1)?.[6] ?? texto };
}

/** Día del período anterior o siguiente. */
export function moverPeriodo(vista: VistaCalendario, texto: string, paso: 1 | -1): string {
  if (vista === 'dia') return sumarDias(texto, paso);
  if (vista === 'semana') return sumarDias(texto, 7 * paso);
  const d = fecha(inicioMes(texto));
  return iso(new Date(d.getFullYear(), d.getMonth() + paso, 1));
}

const MES = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' });
const DIA_LARGO = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const DIA_MES = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' });

const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function tituloPeriodo(vista: VistaCalendario, texto: string): string {
  if (vista === 'dia') return mayuscula(DIA_LARGO.format(fecha(texto)));
  if (vista === 'semana') {
    const { desde, hasta } = rangoVista('semana', texto);
    const a = fecha(desde);
    const b = fecha(hasta);
    return `${DIA_MES.format(a).replace('.', '')} – ${DIA_MES.format(b).replace('.', '')} ${b.getFullYear()}`;
  }
  return mayuscula(MES.format(fecha(texto)));
}

/** Hora «HH:MM» de un «AAAA-MM-DD HH:MM:SS». */
export function hora(fechaHora: string): string {
  return fechaHora.slice(11, 16);
}

/** Minutos desde la medianoche. */
export function minutos(fechaHora: string): number {
  return Number(fechaHora.slice(11, 13)) * 60 + Number(fechaHora.slice(14, 16));
}

/** ¿El evento toca ese día? (Un fin exacto a medianoche no cuenta para el día siguiente.) */
export function tocaDia(ev: { inicio: string; fin: string }, dia: string): boolean {
  const inicioDia = ev.inicio.slice(0, 10);
  let finDia = ev.fin.slice(0, 10);
  if (finDia > inicioDia && ev.fin.slice(11) === '00:00:00') finDia = sumarDias(finDia, -1);
  return inicioDia <= dia && dia <= finDia;
}

/** Va en la franja de «todo el día»: marcado así o de varios días. */
export function esDeDiaCompleto(ev: { inicio: string; fin: string; todoElDia: boolean }): boolean {
  return ev.todoElDia || !tocaDia({ inicio: ev.inicio, fin: ev.inicio }, ev.fin.slice(0, 10));
}

export interface Ubicado<T> {
  evento: T;
  /** Minuto de inicio y de fin dentro del día. */
  desde: number;
  hasta: number;
  columna: number;
  columnas: number;
}

/**
 * Acomoda los eventos con hora de un día en columnas: los que se cruzan van lado a lado y cada
 * grupo de eventos encadenados reparte el ancho. Duración mínima: 20 minutos (para que se vean).
 */
export function acomodarDia<T extends { inicio: string; fin: string }>(
  eventos: T[],
  dia: string,
): Ubicado<T>[] {
  const ubicados: Ubicado<T>[] = eventos
    .map((evento) => {
      const desde = evento.inicio.slice(0, 10) < dia ? 0 : minutos(evento.inicio);
      const hastaReal = evento.fin.slice(0, 10) > dia ? 1440 : minutos(evento.fin);
      return {
        evento,
        desde,
        hasta: Math.min(1440, Math.max(hastaReal, desde + 20)),
        columna: 0,
        columnas: 1,
      };
    })
    .sort((a, b) => a.desde - b.desde || b.hasta - a.hasta);
  let grupo: Ubicado<T>[] = [];
  let finGrupo = -1;
  const cerrar = () => {
    const total = Math.max(1, ...grupo.map((u) => u.columna + 1));
    for (const u of grupo) u.columnas = total;
    grupo = [];
  };
  for (const u of ubicados) {
    if (u.desde >= finGrupo && grupo.length) cerrar();
    const ocupadas = new Set(grupo.filter((g) => g.hasta > u.desde).map((g) => g.columna));
    let c = 0;
    while (ocupadas.has(c)) c++;
    u.columna = c;
    grupo.push(u);
    finGrupo = Math.max(finGrupo, u.hasta);
  }
  if (grupo.length) cerrar();
  return ubicados;
}

/** Suma minutos a 'AAAA-MM-DD HH:MM:SS' (sin zona: aritmética de reloj de pared). */
export function sumarMinutos(fechaHora: string, minutosASumar: number): string {
  const base = Date.parse(`${fechaHora.slice(0, 19).replace(' ', 'T')}Z`);
  return new Date(base + minutosASumar * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}
