import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Fila de llx_pos_tipo_domicilio con su servicio. */
export interface FilaTipoDomicilio {
  rowid: number;
  tipo: string;
  descripcion: string | null;
  fk_product: number | null;
  active: number;
  ref: string | null;
  label: string | null;
  /** Domicilios (llx_domicilios) que usan el tipo. */
  usos: number;
}

/** Tipos de domicilio del POS (integrospos/admin/domicilios.php). */
@Injectable()
export class DomiciliosPosWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Todos los tipos de la entidad (también inactivos), por rowid. */
  async listar(
    entidad: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<FilaTipoDomicilio[]> {
    const f = await this.filas(
      ej,
      sql`SELECT d.rowid, d.tipo, d.descripcion, d.fk_product, d.active, p.ref, p.label,
                 (SELECT COUNT(*) FROM ${t('domicilios')} x WHERE x.fk_tipo_domicilio = d.rowid) AS usos
            FROM ${t('pos_tipo_domicilio')} d
            LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
           WHERE d.entity = ${entidad}
           ORDER BY d.rowid ASC`,
    );
    return f.map((o) => ({
      rowid: n(o.rowid),
      tipo: s(o.tipo) ?? '',
      descripcion: s(o.descripcion),
      fk_product: n(o.fk_product) > 0 ? n(o.fk_product) : null,
      active: n(o.active),
      ref: s(o.ref),
      label: s(o.label),
      usos: n(o.usos),
    }));
  }

  /** Un tipo de la entidad, bloqueado hasta el commit. */
  async unoParaCambiar(
    tx: LegacyEjecutor,
    entidad: number,
    id: number,
  ): Promise<FilaTipoDomicilio | null> {
    await tx.execute(
      sql`SELECT rowid FROM ${t('pos_tipo_domicilio')} WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
    );
    return (await this.listar(entidad, tx)).find((d) => d.rowid === id) ?? null;
  }

  async crear(
    tx: LegacyEjecutor,
    a: { entidad: number; tipo: string; descripcion: string; fkProduct: number | null },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('pos_tipo_domicilio')} (tipo, descripcion, fk_product, entity, active)
      VALUES (${a.tipo}, ${a.descripcion}, ${a.fkProduct}, ${a.entidad}, 1)`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    a: { id: number; tipo: string; descripcion: string; fkProduct: number | null },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('pos_tipo_domicilio')}
         SET tipo = ${a.tipo}, descripcion = ${a.descripcion}, fk_product = ${a.fkProduct}
       WHERE rowid = ${a.id}`);
  }

  async ponerActivo(tx: LegacyEjecutor, id: number, activo: boolean): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('pos_tipo_domicilio')} SET active = ${activo ? 1 : 0} WHERE rowid = ${id}`,
    );
  }

  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('pos_tipo_domicilio')} WHERE rowid = ${id}`);
  }
}
