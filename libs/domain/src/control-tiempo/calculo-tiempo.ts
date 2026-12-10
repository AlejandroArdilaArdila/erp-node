/**
 * Horas de los resúmenes de Control de tiempo (integrostime: getResumenPeriodo y la vista mensual
 * de registros_list_ajax.php). Tipos fijos de la jornada: 1 entrada, 2 salida a almuerzo,
 * 3 retorno de almuerzo y 4 salida (los demás, como el break, no suman horas).
 */
export const TIPO_ENTRADA = 1;
export const TIPO_SALIDA_ALMUERZO = 2;
export const TIPO_RETORNO_ALMUERZO = 3;
export const TIPO_SALIDA = 4;

/** Una marcación vigente: fecha y hora tal como están guardadas ('Y-m-d H:i:s'). */
export interface MarcaTiempo {
  idUsuario: number;
  tipo: number;
  fechaHora: string;
}

export interface DiaTiempo {
  idUsuario: number;
  fecha: string;
  entrada: string | null;
  salidaAlmuerzo: string | null;
  retornoAlmuerzo: string | null;
  salida: string | null;
  minutosAlmuerzo: number;
  horasNetas: number;
  /** Con entrada y una salida posterior. */
  completo: boolean;
}

export interface MesTiempo {
  idUsuario: number;
  dias: number;
  horasNetas: number;
  /** Horas pactadas por semana (jornada del empleado); 0 si no tiene. */
  horasSemana: number;
  /** Horas netas sobre las esperadas en el período; null sin jornada. */
  porcentaje: number | null;
}

const segundos = (f: string) => Date.parse(`${f.replace(' ', 'T')}Z`) / 1000;
const minutos = (desde: string, hasta: string) =>
  Math.round((segundos(hasta) - segundos(desde)) / 60);
const redondear2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Un día por empleado y fecha (marcas en orden de fecha): de cada tipo vale la última del día.
 * Corrige getResumenPeriodo: una salida anterior a la entrada (la salida de la madrugada de un
 * turno de la noche anterior y la entrada de la noche) daba horas negativas; ahora el día queda
 * incompleto, sin horas.
 */
export function resumenDiario(marcas: readonly MarcaTiempo[]): DiaTiempo[] {
  const dias = new Map<string, { idUsuario: number; fecha: string; tipos: Map<number, string> }>();
  for (const m of marcas) {
    const fecha = m.fechaHora.slice(0, 10);
    const clave = `${m.idUsuario}|${fecha}`;
    let d = dias.get(clave);
    if (!d) {
      d = { idUsuario: m.idUsuario, fecha, tipos: new Map() };
      dias.set(clave, d);
    }
    d.tipos.set(m.tipo, m.fechaHora);
  }
  return [...dias.values()].map(({ idUsuario, fecha, tipos }) => {
    const entrada = tipos.get(TIPO_ENTRADA) ?? null;
    const salida = tipos.get(TIPO_SALIDA) ?? null;
    const salidaAlmuerzo = tipos.get(TIPO_SALIDA_ALMUERZO) ?? null;
    const retornoAlmuerzo = tipos.get(TIPO_RETORNO_ALMUERZO) ?? null;
    const completo = entrada !== null && salida !== null && segundos(salida) > segundos(entrada);
    let minutosAlmuerzo = 0;
    let horasNetas = 0;
    if (completo) {
      if (salidaAlmuerzo && retornoAlmuerzo) {
        minutosAlmuerzo = minutos(salidaAlmuerzo, retornoAlmuerzo);
      }
      horasNetas = redondear2((minutos(entrada, salida) - minutosAlmuerzo) / 60);
    }
    return {
      idUsuario,
      fecha,
      entrada,
      salidaAlmuerzo,
      retornoAlmuerzo,
      salida,
      minutosAlmuerzo,
      horasNetas,
      completo,
    };
  });
}

/** Días del período, contando los dos extremos. */
export function diasPeriodo(desde: string, hasta: string): number {
  return Math.round((segundos(`${hasta} 00:00:00`) - segundos(`${desde} 00:00:00`)) / 86400) + 1;
}

/**
 * Un empleado por fila. Corrige la vista mensual del ERP actual: calculaba las semanas
 * esperadas con las mismas horas trabajadas (semanas = horas netas / horas por semana), así que
 * el porcentaje daba casi siempre ~100 %. Ahora las semanas son las del período (días / 7).
 */
export function resumenMensual(
  dias: readonly DiaTiempo[],
  horasSemana: ReadonlyMap<number, number>,
  desde: string,
  hasta: string,
): MesTiempo[] {
  const semanas = diasPeriodo(desde, hasta) / 7;
  const porUsuario = new Map<number, { dias: number; horas: number }>();
  for (const d of dias) {
    const u = porUsuario.get(d.idUsuario) ?? { dias: 0, horas: 0 };
    u.dias += 1;
    u.horas += d.horasNetas;
    porUsuario.set(d.idUsuario, u);
  }
  return [...porUsuario.entries()].map(([idUsuario, u]) => {
    const h = horasSemana.get(idUsuario) ?? 0;
    const horasNetas = redondear2(u.horas);
    return {
      idUsuario,
      dias: u.dias,
      horasNetas,
      horasSemana: h,
      porcentaje: h > 0 ? Math.round((horasNetas / (h * semanas)) * 100) : null,
    };
  });
}
