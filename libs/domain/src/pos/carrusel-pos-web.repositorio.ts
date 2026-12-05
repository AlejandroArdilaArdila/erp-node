import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

export interface FilaCarrusel {
  rowid: number;
  filename: string;
  label: string | null;
  date_start: string;
  date_end: string;
  active: number;
}

/** Escrituras de llx_pos_img_cp (la tabla no tiene entity). */
@Injectable()
export class CarruselPosWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async todas(ej: LegacyEjecutor | LegacyDb = this.db): Promise<FilaCarrusel[]> {
    const [r] = await ej.execute(
      sql`SELECT rowid, filename, label, DATE_FORMAT(date_start, '%Y-%m-%d') AS date_start,
                 DATE_FORMAT(date_end, '%Y-%m-%d') AS date_end, active
            FROM ${t('pos_img_cp')} ORDER BY date_start DESC, rowid DESC`,
    );
    return (r as unknown as Fila[]).map((o) => ({
      rowid: Number(o.rowid),
      filename: String(o.filename),
      label: o.label === null ? null : String(o.label as string),
      date_start: String(o.date_start),
      date_end: String(o.date_end),
      active: Number(o.active),
    }));
  }

  async crear(
    tx: LegacyEjecutor,
    a: { archivo: string; label: string; desde: string; hasta: string; idUsuario: number },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('pos_img_cp')} (filename, label, date_start, date_end, fk_user_creat)
      VALUES (${a.archivo}, ${a.label}, ${a.desde}, ${a.hasta}, ${a.idUsuario})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    a: { id: number; label: string; desde: string; hasta: string },
  ) {
    await tx.execute(sql`
      UPDATE ${t('pos_img_cp')} SET label = ${a.label}, date_start = ${a.desde}, date_end = ${a.hasta}
       WHERE rowid = ${a.id}`);
  }

  async eliminar(tx: LegacyEjecutor, archivo: string): Promise<number> {
    const [r] = await tx.execute(sql`DELETE FROM ${t('pos_img_cp')} WHERE filename = ${archivo}`);
    return (r as unknown as { affectedRows: number }).affectedRows;
  }
}
