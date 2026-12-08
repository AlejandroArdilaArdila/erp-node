import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

export type EstadoHorasExtra = 'pendiente' | 'aprobado' | 'rechazado';

/** Solicitud de horas extra tal como está en la base (las horas, texto decimal). */
export interface SolicitudFila {
  id: number;
  idUsuario: number;
  nombres: string;
  apellidos: string;
  fecha: string;
  desde: string;
  hasta: string;
  actividad: string | null;
  estado: string;
  horasAprobadas: string | null;
  idAprobador: number | null;
  aprobadorNombres: string | null;
  aprobadorApellidos: string | null;
  fechaAprobacion: string | null;
  comentarioAprobacion: string | null;
  fechaCreacion: string | null;
}

export interface EmpleadoOpcion {
  id: number;
  text: string;
}

/**
 * Horas extra que registra integrostime (llx_integrostime_horas_extra) y que nómina aprueba o
 * rechaza (custom/nomina/class/nomina_horas_extra.class.php). Una sola tabla: el empleado crea y
 * edita la solicitud mientras está pendiente; nómina decide cuántas horas se pagan.
 */
@Injectable()
export class HorasExtraRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async listar(
    estados: EstadoHorasExtra[],
    inicio: string | null,
    fin: string | null,
  ): Promise<SolicitudFila[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT h.rowid, h.fk_user, h.fecha, h.hora_desde, h.hora_hasta, h.actividad, h.estado,
                 CAST(h.horas_aprobadas AS CHAR) AS horas_aprobadas, h.fk_user_aprobador,
                 h.fecha_aprobacion, h.comentario_aprobacion, h.date_creation,
                 u.firstname, u.lastname,
                 ua.firstname AS aprobador_firstname, ua.lastname AS aprobador_lastname
          FROM ${t('integrostime_horas_extra')} h
          INNER JOIN ${t('user')} u ON u.rowid = h.fk_user
          LEFT JOIN ${t('user')} ua ON ua.rowid = h.fk_user_aprobador
          WHERE h.status = 1
            AND h.estado IN (${sql.join(
              estados.map((e) => sql`${e}`),
              sql`, `,
            )})
            ${inicio ? sql`AND h.fecha >= ${inicio}` : sql``}
            ${fin ? sql`AND h.fecha <= ${fin}` : sql``}
          ORDER BY h.fecha DESC, h.rowid DESC`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      idUsuario: entero(o.fk_user),
      nombres: texto(o.firstname) ?? '',
      apellidos: texto(o.lastname) ?? '',
      fecha: (texto(o.fecha) ?? '').slice(0, 10),
      desde: (texto(o.hora_desde) ?? '').slice(0, 5),
      hasta: (texto(o.hora_hasta) ?? '').slice(0, 5),
      actividad: texto(o.actividad),
      estado: texto(o.estado) ?? '',
      horasAprobadas: texto(o.horas_aprobadas),
      idAprobador: o.fk_user_aprobador === null ? null : entero(o.fk_user_aprobador),
      aprobadorNombres: texto(o.aprobador_firstname),
      aprobadorApellidos: texto(o.aprobador_lastname),
      fechaAprobacion: texto(o.fecha_aprobacion),
      comentarioAprobacion: texto(o.comentario_aprobacion),
      fechaCreacion: texto(o.date_creation),
    }));
  }

  /** La solicitud activa (status 1), bloqueada hasta el final de la transacción; null si no está. */
  async paraDecidir(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<{ estado: string; desde: string; hasta: string } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT estado, hora_desde, hora_hasta FROM ${t('integrostime_horas_extra')}
          WHERE rowid = ${id} AND status = 1 FOR UPDATE`,
    );
    if (!f) return null;
    return {
      estado: texto(f.estado) ?? '',
      desde: (texto(f.hora_desde) ?? '').slice(0, 5),
      hasta: (texto(f.hora_hasta) ?? '').slice(0, 5),
    };
  }

  async decidir(
    tx: LegacyEjecutor,
    d: {
      id: number;
      estado: 'aprobado' | 'rechazado';
      horas: string;
      idAprobador: number;
      ahora: string;
      comentario: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integrostime_horas_extra')}
          SET estado = ${d.estado}, horas_aprobadas = ${d.horas},
              fk_user_aprobador = ${d.idAprobador}, fecha_aprobacion = ${d.ahora},
              comentario_aprobacion = ${d.comentario}
          WHERE rowid = ${d.id} AND estado = 'pendiente'`,
    );
  }

  /** getUserSelect: empleados activos del grupo de nómina, por nombre (máximo 15). */
  async empleados(idGrupo: number, entidad: number, buscar: string): Promise<EmpleadoOpcion[]> {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const r = await this.filas(
      this.db,
      sql`SELECT u.rowid, CONCAT(u.firstname, ' ', u.lastname) AS nombre
          FROM ${t('user')} u
          WHERE u.statut = 1 AND u.entity IN (0, ${entidad})
            AND EXISTS (SELECT 1 FROM ${t('usergroup_user')} ugu
                        WHERE ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo})
            ${buscar ? sql`AND (u.firstname LIKE ${patron} OR u.lastname LIKE ${patron})` : sql``}
          ORDER BY u.firstname ASC, u.rowid ASC
          LIMIT 15`,
    );
    return r.map((o) => ({ id: entero(o.rowid), text: texto(o.nombre) ?? '' }));
  }
}
