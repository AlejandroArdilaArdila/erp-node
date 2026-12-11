/**
 * Reglas puras de los perfiles de horario (integrosac: schedules.js y
 * IntegraAccessControlSchedule::_validateSeg). Las horas son texto 'HH:MM' y se comparan como
 * tal; '24:00' es "hasta medianoche" (perfil de acceso 24 horas).
 */

/** Día de la semana como lo guarda el ERP clásico: 0 = domingo … 6 = sábado. */
export const DIAS_SEMANA: Record<number, string> = {
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado',
  0: 'Domingo',
};
/** Orden de la semana en pantalla (lunes primero). */
export const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];

/** Marcaciones que toda franja lleva. */
export const CODIGOS_OBLIGATORIOS = ['entrada', 'salida'];
/** Descansos que van en pareja (salida y retorno). */
export const PARES_DESCANSO = [
  { inicio: 'sal_almuerzo', fin: 'ret_almuerzo', nombre: 'Almuerzo' },
  { inicio: 'ent_break', fin: 'sal_break', nombre: 'Break' },
];
const MAX_TOLERANCIA = 600;

export interface TipoParaFranja {
  id: number;
  codigo: string;
  descripcion: string;
}

export interface MarcacionEntrada {
  idTipo: number;
  hora: string;
  toleranciaMin: number;
  toleranciaMarcacionMin: number;
}

export interface DiaEntrada {
  dias: number[];
  marcaciones: MarcacionEntrada[];
  /**
   * Solo acceso, desde `desde` hasta medianoche (24:00), sin marcaciones: como el perfil «Acceso
   * 24 horas» del ERP clásico. Control de tiempo no espera marcaciones esos días.
   */
  hastaMedianoche?: boolean;
  desde?: string;
}

export interface FranjaValida {
  dias: number[];
  inicio: string;
  fin: string;
  marcaciones: MarcacionEntrada[];
}

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export const horaValida = (h: string) => HORA.test(h);

/**
 * Revisa la franja de uno o varios días: entrada y salida obligatorias (salvo acceso hasta
 * medianoche), la entrada antes de la salida, cada marcación dentro de la franja, los descansos
 * completos y en orden, y tolerancias enteras razonables. Corrige el ERP clásico, que solo lo
 * revisaba en el navegador y guardaba descansos a medias o fuera de la franja.
 */
export function revisarFranja(
  d: DiaEntrada,
  tipos: TipoParaFranja[],
): { ok: true; franja: FranjaValida } | { ok: false; error: string } {
  const dias = [...new Set(d.dias)].sort((a, b) => a - b);
  if (dias.length === 0) return { ok: false, error: 'Elija al menos un día.' };
  if (dias.some((x) => !(x in DIAS_SEMANA))) return { ok: false, error: 'Día no válido.' };
  const porId = new Map(tipos.map((t) => [t.id, t]));
  const porCodigo = new Map<string, MarcacionEntrada & { tipo: TipoParaFranja }>();
  for (const m of d.marcaciones) {
    const tipo = porId.get(m.idTipo);
    if (!tipo)
      return { ok: false, error: 'Uno de los tipos de marcación ya no existe o está inactivo.' };
    if (porCodigo.has(tipo.codigo)) {
      return { ok: false, error: `«${tipo.descripcion}» está repetida.` };
    }
    if (!horaValida(m.hora))
      return { ok: false, error: `Escriba la hora de «${tipo.descripcion}» (HH:MM).` };
    for (const [v, nombre] of [
      [m.toleranciaMin, 'la alerta'],
      [m.toleranciaMarcacionMin, 'la tolerancia'],
    ] as const) {
      if (!Number.isInteger(v) || v < 0 || v > MAX_TOLERANCIA) {
        return {
          ok: false,
          error: `Los minutos de ${nombre} de «${tipo.descripcion}» van de 0 a ${MAX_TOLERANCIA}.`,
        };
      }
    }
    porCodigo.set(tipo.codigo, { ...m, tipo });
  }
  if (d.hastaMedianoche) {
    if (porCodigo.size > 0) {
      return { ok: false, error: 'El acceso hasta medianoche no lleva marcaciones.' };
    }
    const desde = d.desde ?? '';
    if (!horaValida(desde)) return { ok: false, error: 'Escriba desde qué hora (HH:MM).' };
    return { ok: true, franja: { dias, inicio: desde, fin: '24:00', marcaciones: [] } };
  }
  const entrada = porCodigo.get('entrada');
  const salida = porCodigo.get('salida');
  if (!entrada) return { ok: false, error: 'Falta la hora de Entrada.' };
  if (!salida) return { ok: false, error: 'Falta la hora de Salida.' };
  const fin = salida.hora;
  if (entrada.hora >= fin) {
    return { ok: false, error: 'La hora de Entrada debe ser anterior a la de Salida.' };
  }
  for (const m of porCodigo.values()) {
    if (m.hora < entrada.hora || m.hora > fin) {
      return {
        ok: false,
        error: `«${m.tipo.descripcion}» (${m.hora}) queda fuera de la franja ${entrada.hora}–${fin}.`,
      };
    }
  }
  for (const par of PARES_DESCANSO) {
    const a = porCodigo.get(par.inicio);
    const b = porCodigo.get(par.fin);
    if (!a && !b) continue;
    if (!a || !b) {
      return { ok: false, error: `${par.nombre}: marque la salida y el retorno, o ninguno.` };
    }
    if (a.hora >= b.hora) {
      return { ok: false, error: `${par.nombre}: el inicio debe ser anterior al fin.` };
    }
  }
  return {
    ok: true,
    franja: {
      dias,
      inicio: entrada.hora,
      fin,
      marcaciones: [...porCodigo.values()].map((m) => ({
        idTipo: m.idTipo,
        hora: m.hora,
        toleranciaMin: m.toleranciaMin,
        toleranciaMarcacionMin: m.toleranciaMarcacionMin,
      })),
    },
  };
}

/** Horas trabajadas de una franja en minutos (sin los descansos en pareja). */
export function minutosFranja(
  inicio: string,
  fin: string,
  marcaciones: Array<{ codigo: string; hora: string | null }>,
): number {
  const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  let total = min(fin) - min(inicio);
  for (const par of PARES_DESCANSO) {
    const a = marcaciones.find((m) => m.codigo === par.inicio)?.hora;
    const b = marcaciones.find((m) => m.codigo === par.fin)?.hora;
    if (a && b && b > a) total -= min(b) - min(a);
  }
  return Math.max(0, total);
}
