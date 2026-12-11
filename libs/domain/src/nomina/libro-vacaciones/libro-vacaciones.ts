/**
 * Libro de vacaciones (custom/nomina: nomina_vacaciones_solicitud.class.php, 5b835d4, 93bcadc y
 * ccb7658; docs/nomina.md): reglas puras de las solicitudes de fechas de vacaciones.
 *
 *   pendiente ──aprobar──▶ aprobada ──(Crear vacaciones)──▶ liquidada
 *       │  ▲                  │
 *       │  └─proponer otra────┤ (el empleado o RR. HH. cambia las fechas: vuelve a pendiente)
 *       ├──sugerir──▶ sugerida ──aceptar──▶ aprobada (con las fechas sugeridas)
 *       └──rechazar──▶ rechazada          cancelar: el empleado o RR. HH., antes de liquidar
 */

export const ESTADOS_SOLICITUD = [
  'pendiente',
  'sugerida',
  'aprobada',
  'rechazada',
  'cancelada',
  'liquidada',
] as const;
export type EstadoSolicitud = (typeof ESTADOS_SOLICITUD)[number];

/** Estados abiertos: cuentan en el saldo, en los cruces y en la bandeja. */
export const ESTADOS_ABIERTOS: readonly EstadoSolicitud[] = ['pendiente', 'sugerida', 'aprobada'];

export const ETIQUETAS_SOLICITUD: Record<EstadoSolicitud, string> = {
  pendiente: 'Pendiente',
  sugerida: 'Fecha sugerida',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  cancelada: 'Cancelada',
  liquidada: 'Liquidada',
};

/** Pasos del historial (llx_nomina_vacaciones_solicitud_log.accion). */
export type AccionSolicitud =
  | 'creada'
  | 'creada_por_rrhh'
  | 'modificada'
  | 'contrapropuesta'
  | 'sugerida'
  | 'sugerencia_aceptada'
  | 'sugerencia_aprobada'
  | 'aprobada'
  | 'rechazada'
  | 'cancelada'
  | 'liquidada'
  | 'liquidacion_eliminada';

/** Máximo de días hábiles de una solicitud. */
export const MAX_DIAS_SOLICITUD = 120;

export const etiquetaEstado = (estado: string): string =>
  ETIQUETAS_SOLICITUD[estado as EstadoSolicitud] ?? estado;

/** SV-00012. */
export const refSolicitud = (id: number): string => `SV-${String(id).padStart(5, '0')}`;

/** ¿AAAA-MM-DD y fecha real? (fechaValida con checkdate). */
export function fechaValida(f: unknown): f is string {
  if (typeof f !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const [a, m, d] = f.split('-').map(Number) as [number, number, number];
  const fecha = new Date(Date.UTC(a, m - 1, d));
  return fecha.getUTCFullYear() === a && fecha.getUTCMonth() === m - 1 && fecha.getUTCDate() === d;
}

/** Fechas que ocupa una solicitud: las sugeridas mientras está "sugerida", si no las pedidas. */
export function fechasVigentes(s: {
  estado: string;
  fechaInicio: string;
  fechaFin: string;
  dias: number;
  sugeridaInicio: string | null;
  sugeridaFin: string | null;
  sugeridaDias: number | null;
}): { inicio: string; fin: string; dias: number } {
  const sug = s.estado === 'sugerida';
  return {
    inicio: sug && s.sugeridaInicio ? s.sugeridaInicio : s.fechaInicio,
    fin: sug && s.sugeridaFin ? s.sugeridaFin : s.fechaFin,
    dias: sug ? (s.sugeridaDias ?? s.dias) : s.dias,
  };
}

/** Error de la regla: no se puede hacer `accion` en ese estado (null si se puede). */
export function errorEstado(
  estado: string,
  permitidos: readonly EstadoSolicitud[],
  accion: string,
): string | null {
  return (permitidos as readonly string[]).includes(estado)
    ? null
    : `No se puede ${accion} una solicitud en estado "${etiquetaEstado(estado)}".`;
}

/** Errores de los días pedidos (calcularFechas), o null. */
export function errorFechas(inicio: unknown, dias: number): string | null {
  if (!fechaValida(inicio)) return 'La fecha de inicio no es válida.';
  if (!Number.isInteger(dias) || dias <= 0) return 'Los días a tomar deben ser mayores a cero.';
  if (dias > MAX_DIAS_SOLICITUD) {
    return `No se pueden pedir más de ${MAX_DIAS_SOLICITUD} días en una sola solicitud.`;
  }
  return null;
}

/** dd/mm/aaaa (dol_print_date 'day'). */
export const fechaCorta = (f: string): string => f.slice(0, 10).split('-').reverse().join('/');

/** Solicitud abierta del mismo empleado que se cruza con [inicio, fin] (validarSinCruce). */
export function cruceSolicitud(
  abiertas: ReadonlyArray<{ estado: string; inicio: string; fin: string }>,
  inicio: string,
  fin: string,
): string | null {
  for (const o of abiertas) {
    if (o.inicio <= fin && o.fin >= inicio) {
      return `Ya hay otra solicitud abierta (${etiquetaEstado(o.estado)}) del ${fechaCorta(o.inicio)} al ${fechaCorta(o.fin)} que se cruza con estas fechas.`;
    }
  }
  return null;
}

/** Saldo del libro: causados − tomados − comprometidos en solicitudes abiertas (puede ser < 0). */
export interface SaldoLibro {
  causados: number;
  tomados: number;
  comprometidos: number;
  disponibles: number;
}

export function saldoLibro(causados: number, tomados: number, comprometidos: number): SaldoLibro {
  return { causados, tomados, comprometidos, disponibles: causados - tomados - comprometidos };
}

/** Compañero del mismo centro de costo que sale en esas fechas. */
export interface CruceCentro {
  nombre: string;
  inicio: string;
  fin: string;
  estado: string;
}

/** Avisos que no bloquean: saldo insuficiente y compañeros del mismo centro de costo. */
export function avisosSolicitud(
  dias: number,
  saldo: SaldoLibro | null,
  cruces: readonly CruceCentro[],
): string[] {
  const avisos: string[] = [];
  if (saldo && dias > saldo.disponibles) {
    avisos.push(
      `Pide ${dias} días y tiene ${Math.max(0, saldo.disponibles)} disponibles: serían vacaciones anticipadas.`,
    );
  }
  if (cruces.length > 0) {
    avisos.push(
      `En esas fechas también salen de su centro de costo: ${[...new Set(cruces.map((c) => c.nombre))].join(', ')}.`,
    );
  }
  return avisos;
}
