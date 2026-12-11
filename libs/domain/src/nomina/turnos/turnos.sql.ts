import { PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';
import { texto, entero, enteroONulo } from '../comun/valores.js';
import type { ColumnaNovedad, Concepto } from './turnos.tipos.js';

/**
 * Piezas de SQL y conversión de filas que comparten los repositorios de turnos
 * (solo los `*.repositorio.ts` las usan).
 */

export const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

export type Fila = Record<string, unknown>;

export const fecha = (v: unknown) => (texto(v) ?? '').slice(0, 10);

export const lista = (ids: readonly number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

export function aConcepto(f: Fila): Concepto {
  return {
    id: entero(f.rowid),
    fkRol: enteroONulo(f.fk_rol) || null,
    codigo: texto(f.codigo) ?? '',
    horas: texto(f.horas) ?? '0',
    horaInicio: texto(f.hora_inicio),
    horaFin: texto(f.hora_fin),
    aplicaAlmuerzo: entero(f.aplica_almuerzo) !== 0,
    horaInicioAlmuerzo: texto(f.hora_inicio_almuerzo),
    duracionAlmuerzoMin: enteroONulo(f.duracion_almuerzo_min),
    aplicaBreak: entero(f.aplica_break) !== 0,
    horaInicioBreak: texto(f.hora_inicio_break),
    duracionBreakMin: enteroONulo(f.duracion_break_min),
    esLaborable: entero(f.es_laborable) !== 0,
    descripcion: texto(f.descripcion) ?? '',
    color: texto(f.color) ?? '',
    activo: entero(f.active) !== 0,
  };
}

export const COLUMNAS_CONCEPTO = sql.raw(
  'rowid, fk_rol, codigo, horas, hora_inicio, hora_fin, aplica_almuerzo, hora_inicio_almuerzo, ' +
    'duracion_almuerzo_min, aplica_break, hora_inicio_break, duracion_break_min, es_laborable, ' +
    'descripcion, color, active',
);

/** Marcas de entrada/salida reales del día (integrostime); sin la tabla, 0. */
export const marcasCiclo = (conRegistro: boolean) =>
  conRegistro
    ? sql`(SELECT COUNT(DISTINCT re.tipo) FROM ${t('integrostime_registro')} re
           WHERE re.fk_user = a.fk_user AND re.fecha_hora >= a.fecha
             AND re.fecha_hora < a.fecha + INTERVAL 1 DAY
             AND re.tipo IN (1, 4) AND re.status = 1)`
    : sql`0`;

/** ¿Hay una marca de entrada real ese día? */
export const fichado = (conRegistro: boolean) =>
  conRegistro
    ? sql`(SELECT COUNT(*) FROM ${t('integrostime_registro')} re
           WHERE re.fk_user = a.fk_user AND re.fecha_hora >= a.fecha
             AND re.fecha_hora < a.fecha + INTERVAL 1 DAY AND re.tipo = 1 AND re.status = 1)`
    : sql`0`;

export function origenDe(f: Fila): Record<ColumnaNovedad, number | null> {
  return {
    fk_vacacion: enteroONulo(f.fk_vacacion) || null,
    fk_incapacidad: enteroONulo(f.fk_incapacidad) || null,
    fk_licencia: enteroONulo(f.fk_licencia) || null,
    fk_inasistencia: enteroONulo(f.fk_inasistencia) || null,
  };
}
