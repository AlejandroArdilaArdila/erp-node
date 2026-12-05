import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

export interface NuevaNotificacion {
  entidad: number;
  idUsuario: number;
  titulo: string;
  mensaje: string;
  url: string | null;
  icono: string;
  color: string;
  hash: string;
  /** Hora local 'YYYY-MM-DD HH:MM:SS' (como date() de PHP en dashboardNotificar). */
  fecha: string;
}

/** Bandeja de notificaciones del inicio (llx_informes_notificacion, la "campana"). */
@Injectable()
export class NotificacionesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** ¿El usuario ya tiene una notificación con esa huella (leída o no)? */
  async existe(idUsuario: number, hash: string): Promise<boolean> {
    const [f] = await this.db.execute(sql`
      SELECT rowid FROM ${t('informes_notificacion')}
       WHERE fk_user = ${idUsuario} AND hash_resultado = ${hash} LIMIT 1`);
    return (f as unknown as unknown[]).length > 0;
  }

  /** Inserta la notificación y devuelve su id. */
  async insertar(n: NuevaNotificacion): Promise<number> {
    const [r] = await this.db.execute(sql`
      INSERT INTO ${t('informes_notificacion')}
        (entity, fk_user, fk_alerta, fk_widget, titulo, mensaje, url, icono, color, hash_resultado,
         date_creation)
      VALUES (${n.entidad}, ${n.idUsuario}, NULL, NULL, ${n.titulo}, ${n.mensaje}, ${n.url},
              ${n.icono}, ${n.color}, ${n.hash}, ${n.fecha})`);
    return Number((r as unknown as { insertId: number }).insertId);
  }
}
