import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;

/** Turno del POS (llx_integrospos_turnos); horas 'HH:MM'. */
export interface FilaTurno {
  rowid: number;
  nombre: string;
  hora_inicio: string;
  hora_fin: string;
  activo: number;
  /** Aperturas / cierres de caja (llx_integrospos_terminal_aperturacierre) que lo usan. */
  usos: number;
}

/** Turnos del POS (integrospos/admin/turnosPos.php). */
@Injectable()
export class TurnosPosWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Turnos de la entidad por hora de inicio (como la tabla de integros). */
  async listar(entidad: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<FilaTurno[]> {
    const f = await this.filas(
      ej,
      sql`SELECT tu.rowid, tu.nombre, TIME_FORMAT(tu.hora_inicio, '%H:%i') AS hora_inicio,
                 TIME_FORMAT(tu.hora_fin, '%H:%i') AS hora_fin, tu.activo,
                 (SELECT COUNT(*) FROM ${t('integrospos_terminal_aperturacierre')} a WHERE a.fk_turno = tu.rowid) AS usos
            FROM ${t('integrospos_turnos')} tu
           WHERE tu.entity = ${entidad}
           ORDER BY tu.hora_inicio ASC, tu.rowid ASC`,
    );
    return f.map((o) => ({
      rowid: n(o.rowid),
      nombre: s(o.nombre),
      hora_inicio: s(o.hora_inicio),
      hora_fin: s(o.hora_fin),
      activo: n(o.activo),
      usos: n(o.usos),
    }));
  }

  async unoParaCambiar(tx: LegacyEjecutor, entidad: number, id: number): Promise<FilaTurno | null> {
    await tx.execute(
      sql`SELECT rowid FROM ${t('integrospos_turnos')} WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
    );
    return (await this.listar(entidad, tx)).find((x) => x.rowid === id) ?? null;
  }

  /** Otro turno con la misma hora de inicio o de fin (bloqueados hasta el commit). */
  async horaRepetida(
    tx: LegacyEjecutor,
    a: { entidad: number; excepto: number; inicio: string; fin: string },
  ): Promise<boolean> {
    const f = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integrospos_turnos')}
           WHERE entity = ${a.entidad} AND rowid <> ${a.excepto}
             AND (hora_inicio = ${`${a.inicio}:00`} OR hora_fin = ${`${a.fin}:00`}) FOR UPDATE`,
    );
    return f.length > 0;
  }

  async crear(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      nombre: string;
      inicio: string;
      fin: string;
      activo: boolean;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integrospos_turnos')} (nombre, hora_inicio, hora_fin, activo, fk_user, date_creation, entity)
      VALUES (${a.nombre}, ${`${a.inicio}:00`}, ${`${a.fin}:00`}, ${a.activo ? 1 : 0}, ${a.idUsuario}, ${a.ahora}, ${a.entidad})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    a: { id: number; nombre: string; inicio: string; fin: string; activo: boolean; ahora: string },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integrospos_turnos')}
         SET nombre = ${a.nombre}, hora_inicio = ${`${a.inicio}:00`}, hora_fin = ${`${a.fin}:00`},
             activo = ${a.activo ? 1 : 0}, date_modification = ${a.ahora}
       WHERE rowid = ${a.id}`);
  }

  async ponerActivo(
    tx: LegacyEjecutor,
    a: { id: number; activo: boolean; ahora: string },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integrospos_turnos')} SET activo = ${a.activo ? 1 : 0}, date_modification = ${a.ahora}
       WHERE rowid = ${a.id}`);
  }

  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('integrospos_turnos')} WHERE rowid = ${id}`);
  }
}
