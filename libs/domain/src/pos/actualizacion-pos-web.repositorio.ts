import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Publicación del historial (llx_integrospos_actualizaciones_historial). */
export interface PublicacionPos {
  id: number;
  version: string;
  build: number;
  changelog: string;
  forzar: boolean;
  archivos: string | null;
  usuario: string | null;
  /** 'YYYY-MM-DD HH:mm:ss'. */
  creada: string | null;
  notificada: string | null;
}

/** Historial de publicaciones del POS de escritorio (integrospos/admin/actualizacionPos.php). */
@Injectable()
export class ActualizacionPosWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private aPublicacion(o: Fila): PublicacionPos {
    const nombre = [s(o.firstname), s(o.lastname)].filter(Boolean).join(' ');
    return {
      id: n(o.rowid),
      version: s(o.version) ?? '',
      build: n(o.build),
      changelog: s(o.changelog) ?? '',
      forzar: n(o.forzar) === 1,
      archivos: s(o.archivos),
      usuario: nombre || s(o.login),
      creada: s(o.creada),
      notificada: s(o.notificada),
    };
  }

  async contar(entidad: number): Promise<number> {
    const [c] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS nb FROM ${t('integrospos_actualizaciones_historial')} WHERE entity = ${entidad}`,
    );
    return n(c?.nb);
  }

  /** Una página de la más nueva a la más vieja, con una fila de más para comparar la última. */
  async historial(
    entidad: number,
    desde: number,
    cantidad: number,
  ): Promise<{ total: number; filas: PublicacionPos[] }> {
    const [[c], f] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT COUNT(*) AS nb FROM ${t('integrospos_actualizaciones_historial')} WHERE entity = ${entidad}`,
      ),
      this.filas(
        this.db,
        sql`SELECT h.rowid, h.version, h.build, h.changelog, h.forzar, h.archivos,
                   DATE_FORMAT(h.date_creation, '%Y-%m-%d %H:%i:%s') AS creada,
                   DATE_FORMAT(h.date_notificacion, '%Y-%m-%d %H:%i:%s') AS notificada,
                   u.login, u.firstname, u.lastname
              FROM ${t('integrospos_actualizaciones_historial')} h
              LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user
             WHERE h.entity = ${entidad}
             ORDER BY h.rowid DESC LIMIT ${cantidad + 1} OFFSET ${desde}`,
      ),
    ]);
    return { total: n(c?.nb), filas: f.map((o) => this.aPublicacion(o)) };
  }

  /** Todas las publicaciones de la entidad (para la auditoría), por rowid. */
  async todas(tx: LegacyEjecutor, entidad: number): Promise<PublicacionPos[]> {
    const f = await this.filas(
      tx,
      sql`SELECT rowid, version, build, changelog, forzar, archivos,
                 DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS creada,
                 DATE_FORMAT(date_notificacion, '%Y-%m-%d %H:%i:%s') AS notificada
            FROM ${t('integrospos_actualizaciones_historial')} WHERE entity = ${entidad} ORDER BY rowid`,
    );
    return f.map((o) => this.aPublicacion(o));
  }

  async publicar(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      version: string;
      build: number;
      changelog: string;
      forzar: boolean;
      idUsuario: number;
      ahora: string;
      /** Instaladores reemplazados (solo al subirlos). */
      archivos?: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integrospos_actualizaciones_historial')} (version, build, changelog, forzar, archivos, fk_user, date_creation, entity)
      VALUES (${a.version}, ${a.build}, ${a.changelog}, ${a.forzar ? 1 : 0}, ${a.archivos ?? null}, ${a.idUsuario}, ${a.ahora}, ${a.entidad})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Marca como notificada la última publicación de la entidad (null si no hay ninguna). */
  async marcarNotificada(
    tx: LegacyEjecutor,
    entidad: number,
    ahora: string,
  ): Promise<number | null> {
    const [u] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integrospos_actualizaciones_historial')}
           WHERE entity = ${entidad} ORDER BY rowid DESC LIMIT 1 FOR UPDATE`,
    );
    if (!u) return null;
    await tx.execute(sql`
      UPDATE ${t('integrospos_actualizaciones_historial')} SET date_notificacion = ${ahora} WHERE rowid = ${n(u.rowid)}`);
    return n(u.rowid);
  }
}
