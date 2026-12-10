import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';
import { TIPO_SALIDA } from './calculo-tiempo.js';
import type { HorasManuales } from './reglas-horas-extra.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const fechaTexto = (v: unknown): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace('T', ' ');
  return texto(v);
};
const diaTexto = (v: unknown): string => (fechaTexto(v) ?? '').slice(0, 10);
const lista = (valores: readonly string[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

/** Solicitud de horas extra propia (llx_integrostime_horas_extra). */
export interface SolicitudHorasExtra {
  id: number;
  fecha: string;
  /** 'HH:MM:SS'. */
  desde: string;
  hasta: string;
  /** HTML del editor del ERP actual, o texto. */
  actividad: string;
  estado: string;
}

/** Turno programado de un día (nomina_turnos_asignacion con su concepto). */
export interface TurnoProgramado {
  fecha: string;
  codigo: string;
  descripcion: string;
  color: string | null;
  horaInicio: string | null;
  horaFin: string | null;
}

/**
 * Horas extra y programación de "Mi jornada" (integrostime: getHorasExtraDia, getHoraExtra,
 * registrarHoraExtra, actualizarHoraExtra, getSalidasTardiasSinJustificar y getTurnosPorRango).
 */
@Injectable()
export class HorasExtraJornadaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(
    ej: LegacyEjecutor | null,
    consulta: ReturnType<typeof sql>,
  ): Promise<Fila[]> {
    const [r] = await (ej ?? this.db).execute(consulta);
    return r as unknown as Fila[];
  }

  private aSolicitud = (f: Fila): SolicitudHorasExtra => ({
    id: n(f.rowid),
    fecha: diaTexto(f.fecha),
    desde: texto(f.hora_desde) ?? '',
    hasta: texto(f.hora_hasta) ?? '',
    actividad: texto(f.actividad) ?? '',
    estado: texto(f.estado) ?? '',
  });

  /** Solicitudes vigentes del día, por hora de inicio. */
  async delDia(idUsuario: number, fecha: string): Promise<SolicitudHorasExtra[]> {
    const r = await this.filas(
      null,
      sql`SELECT rowid, fecha, hora_desde, hora_hasta, actividad, estado
          FROM ${t('integrostime_horas_extra')}
          WHERE fk_user = ${idUsuario} AND fecha = ${fecha} AND status = 1
          ORDER BY hora_desde, rowid`,
    );
    return r.map(this.aSolicitud);
  }

  /** Una solicitud vigente del empleado, o null. */
  async solicitud(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    id: number,
  ): Promise<SolicitudHorasExtra | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, fecha, hora_desde, hora_hasta, actividad, estado
          FROM ${t('integrostime_horas_extra')}
          WHERE rowid = ${id} AND fk_user = ${idUsuario} AND status = 1 LIMIT 1
          ${ej ? sql`FOR UPDATE` : sql``}`,
    );
    return f ? this.aSolicitud(f) : null;
  }

  async insertar(
    ej: LegacyEjecutor,
    s: {
      idUsuario: number;
      fecha: string;
      desde: string;
      hasta: string;
      actividad: string;
      ahora: string;
    },
  ): Promise<number> {
    const [r] = await ej.execute(
      sql`INSERT INTO ${t('integrostime_horas_extra')}
            (fk_user, fecha, hora_desde, hora_hasta, actividad, estado, status, date_creation,
             fk_user_creat, tms)
          VALUES (${s.idUsuario}, ${s.fecha}, ${s.desde}, ${s.hasta}, ${s.actividad}, 'pendiente',
                  1, ${s.ahora}, ${s.idUsuario}, ${s.ahora})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Cambia una solicitud que sigue pendiente. Devuelve si la cambió. */
  async actualizar(
    ej: LegacyEjecutor,
    id: number,
    s: { desde: string; hasta: string; actividad: string; ahora: string },
  ): Promise<boolean> {
    const [r] = await ej.execute(
      sql`UPDATE ${t('integrostime_horas_extra')}
          SET hora_desde = ${s.desde}, hora_hasta = ${s.hasta}, actividad = ${s.actividad},
              tms = ${s.ahora}
          WHERE rowid = ${id} AND status = 1 AND estado = 'pendiente'`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows > 0;
  }

  /**
   * Salidas con alerta de "después de la hora pactada" desde esa fecha, sin una solicitud de
   * horas extra vigente ese día. Más recientes primero.
   */
  async salidasConAlerta(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    desde: string,
  ): Promise<{ fechaHora: string; motivo: string }[]> {
    const r = await this.filas(
      ej,
      sql`SELECT r.fecha_hora, r.motivo_alerta
          FROM ${t('integrostime_registro')} r
          WHERE r.fk_user = ${idUsuario} AND r.status = 1 AND r.tipo = ${TIPO_SALIDA}
            AND r.alerta = 1 AND r.motivo_alerta LIKE '%después de la hora pactada%'
            AND r.fecha_hora >= ${desde}
            AND NOT EXISTS (
              SELECT 1 FROM ${t('integrostime_horas_extra')} h
              WHERE h.fk_user = r.fk_user AND h.fecha = DATE(r.fecha_hora) AND h.status = 1)
          ORDER BY r.fecha_hora DESC`,
    );
    return r.map((f) => ({
      fechaHora: fechaTexto(f.fecha_hora) ?? '',
      motivo: texto(f.motivo_alerta) ?? '',
    }));
  }

  /** Horas manuales de Turnos de esos días (horas_manual_inicio y _fin). */
  async horasManuales(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    fechas: readonly string[],
  ): Promise<HorasManuales[]> {
    if (fechas.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT fecha, horas_manual_inicio, horas_manual_fin
          FROM ${t('nomina_turnos_asignacion')}
          WHERE fk_user = ${idUsuario} AND active = 1
            AND horas_manual_inicio IS NOT NULL AND horas_manual_fin IS NOT NULL
            AND fecha IN (${lista(fechas)})`,
    );
    return r.map((f) => ({
      fecha: diaTexto(f.fecha),
      inicio: texto(f.horas_manual_inicio) ?? '',
      fin: texto(f.horas_manual_fin) ?? '',
    }));
  }

  /** Turnos asignados del rango, por fecha. */
  async programacion(idUsuario: number, desde: string, hasta: string): Promise<TurnoProgramado[]> {
    const r = await this.filas(
      null,
      sql`SELECT a.fecha, tt.codigo, tt.descripcion, tt.color, tt.hora_inicio, tt.hora_fin
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.fk_user = ${idUsuario} AND a.active = 1 AND a.fecha BETWEEN ${desde} AND ${hasta}
          ORDER BY a.fecha, a.rowid`,
    );
    return r.map((f) => ({
      fecha: diaTexto(f.fecha),
      codigo: texto(f.codigo) ?? '',
      descripcion: texto(f.descripcion) ?? '',
      color: texto(f.color),
      horaInicio: texto(f.hora_inicio),
      horaFin: texto(f.hora_fin),
    }));
  }
}
