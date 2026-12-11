import { Decimal } from '@erp/shared';
import { HttpException, BadRequestException, ConflictException } from '@nestjs/common';
import type { SemanaExceso } from './exceso-semanal.reglas.js';
import {
  type Concepto,
  type Asignacion,
  COLUMNAS_NOVEDAD,
  type RangoNovedad,
  type DatosConcepto,
} from './turnos.tipos.js';
import { horaValida } from '../comun/validacion.js';

/**
 * Reglas puras de turnos (sin base de datos): validación y lectura del cuerpo de las peticiones,
 * textos de error y conversión de asignaciones y conceptos.
 */

export type Cuerpo = Record<string, unknown>;

/** Códigos que pinta una novedad: vacación, incapacidad, licencia, inasistencia. */
export const CODIGOS_NOVEDAD = new Set(['V', 'I', 'L', 'X']);

export const NOMBRES_DIA = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa', 'Do'];

export const ACCIONES = ['', 'Creado', 'Editado', 'Eliminado'];

export const ETIQUETAS_MARCA: Record<number, string> = {
  1: 'Entrada',
  2: 'Salida a almuerzo',
  3: 'Retorno de almuerzo',
  4: 'Salida jornada',
  5: 'Entrada Break',
  6: 'Salida de Break',
};

export const MAX_HORAS_CONCEPTO = Decimal.desdeTexto('999.99');

export const MAX_HORAS_EXCESO = Decimal.desdeTexto('9999.99');

export const VINCULADO = 'Este período ya está vinculado y no se puede editar';

export const DE_NOVEDAD_CAMBIAR =
  'Este día viene de una vacación/incapacidad/licencia/inasistencia registrada y no se puede cambiar a mano';

export const DE_NOVEDAD_ELIMINAR =
  'Este día viene de una vacación/incapacidad/licencia/inasistencia registrada y no se puede eliminar a mano';

/** 423 Locked, como RestException(423) del PHP. */
export const bloqueado = (error: string) => new HttpException({ error }, 423);

export const malo = (error: string) => new BadRequestException({ error });

/** !empty() de PHP. */
export const lleno = (v: unknown) =>
  !(v === undefined || v === null || v === false || v === '' || v === '0' || v === 0) &&
  !(Array.isArray(v) && v.length === 0);

/** (int) de PHP sobre un valor de la petición (0 si no es un número). */
export function entero(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return 0;
  const m = /^\s*[+-]?\d+/.exec(v);
  return m ? Number(m[0]) : 0;
}

export const textoDe = (v: unknown) =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';

/** Número decimal de la petición (número o texto numérico); null si no lo es. */
export function decimalDe(v: unknown): Decimal | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Decimal.desdeTexto(String(v)) : null;
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Decimal.desdeTexto(v);
  return null;
}

/** Primeros n caracteres (mb_substr). */
export const recortar = (s: string, n: number) => Array.from(s).slice(0, n).join('');

/**
 * La columna color es VARCHAR(7): rgba(...) y #RRGGBBAA se pasan a #rrggbb; lo demás al gris por
 * defecto (_normalizarColor).
 */
export function normalizarColor(valor: unknown): string {
  const c = textoDe(valor);
  const rgb = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(c);
  if (rgb) {
    return `#${[rgb[1], rgb[2], rgb[3]]
      .map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0'))
      .join('')}`;
  }
  if (/^#[0-9a-fA-F]{6,8}$/.test(c)) return c.slice(0, 7);
  return '#E0E0E0';
}

/** Conceptos de un rol: los generales y, encima, los del rol con el mismo código (getConceptosByRol). */
export function conceptosDelRol(generales: Concepto[], delRol: Concepto[]): Concepto[] {
  const porCodigo = new Map<string, Concepto>();
  for (const c of generales) porCodigo.set(c.codigo, c);
  for (const c of delRol) porCodigo.set(c.codigo, c);
  return [...porCodigo.values()].sort((a, b) =>
    a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0,
  );
}

const hhmm5 = (v: string | null) => (v === null ? null : v.slice(0, 5));

/** Segundos entre dos 'AAAA-MM-DD HH:MM:SS' (sin zona: las dos en la misma). */
export function segundos(desde: string, hasta: string): number {
  const ms = (s: string) =>
    Date.UTC(
      Number(s.slice(0, 4)),
      Number(s.slice(5, 7)) - 1,
      Number(s.slice(8, 10)),
      Number(s.slice(11, 13)),
      Number(s.slice(14, 16)),
      Number(s.slice(17, 19)),
    );
  return Math.round((ms(hasta) - ms(desde)) / 1000);
}

export function semanaATexto(semana: string, s: SemanaExceso, conDias: boolean) {
  return {
    semana_inicio: semana,
    semana_fin: s.semana_fin,
    programadas: s.programadas.toString(),
    trabajadas: s.trabajadas.toString(),
    exceso: s.exceso.toString(),
    diasNoCuentan: s.diasNoCuentan,
    confirmado: s.confirmado && {
      horas: s.confirmado.horas.toString(),
      horas_calculadas: s.confirmado.horas_calculadas.toString(),
      nota: s.confirmado.nota,
      usuario: s.confirmado.usuario,
      fecha: s.confirmado.fecha,
    },
    cambio: s.cambio,
    ...(conDias
      ? {
          dias: s.dias.map((d) => ({
            fecha: d.fecha,
            horas: d.horas.toString(),
            hora_inicio: d.hora_inicio,
            hora_fin: d.hora_fin,
          })),
        }
      : {}),
  };
}

export function aAsignacion(a: Asignacion) {
  const tieneSoporte =
    (a.codigo === 'V' && a.origen.fk_vacacion !== null) ||
    (a.codigo === 'I' && a.origen.fk_incapacidad !== null) ||
    (a.codigo === 'L' && a.origen.fk_licencia !== null) ||
    (a.codigo === 'X' && a.origen.fk_inasistencia !== null);
  return {
    id: a.id,
    fk_user: a.idUsuario,
    fecha: a.fecha,
    fk_turno_tipo: a.idTipo,
    codigo: a.codigo,
    color: a.color,
    horas: Decimal.desdeTexto(a.horas).toString(),
    hora_inicio: hhmm5(a.horaInicio),
    hora_fin: hhmm5(a.horaFin),
    horas_manual: a.horasManual === null ? null : Decimal.desdeTexto(a.horasManual).toString(),
    horas_manual_inicio: hhmm5(a.manualInicio),
    horas_manual_fin: hhmm5(a.manualFin),
    es_laborable: a.esLaborable,
    descripcion: a.descripcion,
    sin_soporte: CODIGOS_NOVEDAD.has(a.codigo) && !tieneSoporte,
    bloqueada: COLUMNAS_NOVEDAD.some((c) => a.origen[c] !== null),
    comentario_fichaje: a.comentarioFichaje,
    fichado: a.fichado,
    confirmado_sin_fichaje: a.confirmadoSinFichaje,
  };
}

export function buscarRango(rangos: RangoNovedad[], idUsuario: number, fecha: string) {
  return rangos.find((r) => r.idUsuario === idUsuario && fecha >= r.inicio && fecha <= r.fin);
}

export const duplicado = () =>
  new ConflictException({ error: 'Ya existe un concepto con ese código en este alcance' });

export const esDuplicado = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ER_DUP_ENTRY';

/** anio y mes de la petición (mes 1–12). `exigir`: si faltan, 400; si no, null. */
export function anioMes(c: Cuerpo, exigir: boolean): { anio: number; mes: number } | null {
  if (!lleno(c.anio) || !lleno(c.mes)) {
    if (exigir) throw malo('anio y mes requeridos');
    return null;
  }
  const anio = entero(c.anio);
  const mes = entero(c.mes);
  if (anio < 1900 || anio > 9999 || mes < 1 || mes > 12) throw malo('anio o mes inválido');
  return { anio, mes };
}

/** Datos de un concepto de turno validados (add-concepto / update-concepto). */
export function datosConcepto(c: Cuerpo): DatosConcepto {
  const codigo = textoDe(c.codigo);
  if (codigo === '') throw malo('El código es obligatorio');
  if (Array.from(codigo).length > 10) throw malo('El código no puede pasar de 10 caracteres');
  const horas =
    c.horas === undefined || c.horas === null || c.horas === '' ? Decimal.CERO : decimalDe(c.horas);
  if (
    !horas ||
    Decimal.CERO.mayorQue(horas) ||
    horas.mayorQue(MAX_HORAS_CONCEPTO) ||
    horas.redondear(2).toString() !== horas.toString()
  ) {
    throw malo('horas debe ser un número entre 0 y 999.99 con hasta 2 decimales');
  }
  const descripcion = textoDe(c.descripcion);
  if (Array.from(descripcion).length > 100)
    throw malo('La descripción no puede pasar de 100 caracteres');
  const hora = (v: unknown, nombre: string) => {
    if (!lleno(v)) return null;
    const h = horaValida(v);
    if (!h) throw malo(`${nombre} debe ser una hora HH:MM`);
    return h;
  };
  const minutos = (v: unknown, nombre: string) => {
    if (!lleno(v)) return null;
    const n = decimalDe(v);
    const s = n?.toString() ?? '';
    if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > 32767) {
      throw malo(`${nombre} debe ser un número de minutos`);
    }
    return Number(s);
  };
  const aplicaAlmuerzo = lleno(c.aplica_almuerzo);
  const aplicaBreak = lleno(c.aplica_break);
  return {
    codigo,
    horas: horas.toString(),
    horaInicio: hora(c.hora_inicio, 'hora_inicio'),
    horaFin: hora(c.hora_fin, 'hora_fin'),
    aplicaAlmuerzo,
    horaInicioAlmuerzo: aplicaAlmuerzo
      ? hora(c.hora_inicio_almuerzo, 'hora_inicio_almuerzo')
      : null,
    duracionAlmuerzoMin: aplicaAlmuerzo
      ? minutos(c.duracion_almuerzo_min, 'duracion_almuerzo_min')
      : null,
    aplicaBreak,
    horaInicioBreak: aplicaBreak ? hora(c.hora_inicio_break, 'hora_inicio_break') : null,
    duracionBreakMin: aplicaBreak ? minutos(c.duracion_break_min, 'duracion_break_min') : null,
    esLaborable: 'es_laborable' in c ? lleno(c.es_laborable) : true,
    descripcion,
    color: normalizarColor(c.color ?? '#E0E0E0'),
  };
}
