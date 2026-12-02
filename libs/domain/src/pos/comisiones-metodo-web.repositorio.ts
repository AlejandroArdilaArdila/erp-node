import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Fila de llx_pos_comision_metodo_pago con su método de pago y su servicio. */
export interface FilaComisionMetodo {
  rowid: number;
  fk_account: number;
  fk_product: number;
  porcentaje: string;
  monto_fijo: string;
  agregar_automatico: number;
  pedir_pin: number;
  active: number;
  ba_ref: string | null;
  ba_label: string | null;
  p_ref: string | null;
  p_label: string | null;
  price: string | null;
  price_ttc: string | null;
  tva_tx: string | null;
}

export interface DatosComisionMetodo {
  fkAccount: number;
  fkProduct: number;
  porcentaje: string;
  montoFijo: string;
  agregarAutomatico: boolean;
  pedirPin: boolean;
}

const COLUMNAS_SI_NO = ['agregar_automatico', 'pedir_pin', 'active'] as const;
export type ColumnaSiNoComision = (typeof COLUMNAS_SI_NO)[number];

const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/**
 * Comisión por método de pago (integrospos/lib/comisionMetodo.lib.php): la tabla
 * llx_pos_comision_metodo_pago y los catálogos de la pantalla (métodos de pago con la etiqueta POS y
 * servicios a la venta).
 */
@Injectable()
export class ComisionesMetodoWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** integrosposComisionMetodoListar: ordenadas por método de pago y rowid. */
  async listar(
    entidad: number,
    soloActivas: boolean,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<FilaComisionMetodo[]> {
    const f = await this.filas(
      ej,
      sql`SELECT c.rowid, c.fk_account, c.fk_product, c.porcentaje, c.monto_fijo,
                 c.agregar_automatico, c.pedir_pin, c.active,
                 ba.ref AS ba_ref, ba.label AS ba_label,
                 p.ref AS p_ref, p.label AS p_label, p.price, p.price_ttc, p.tva_tx
            FROM ${t('pos_comision_metodo_pago')} c
            LEFT JOIN ${t('bank_account')} ba ON ba.rowid = c.fk_account
            LEFT JOIN ${t('product')} p ON p.rowid = c.fk_product
           WHERE c.entity = ${entidad} ${soloActivas ? sql`AND c.active = 1` : sql``}
           ORDER BY ba.label ASC, c.rowid ASC`,
    );
    return f.map((o) => ({
      rowid: n(o.rowid),
      fk_account: n(o.fk_account),
      fk_product: n(o.fk_product),
      porcentaje: s(o.porcentaje) ?? '0',
      monto_fijo: s(o.monto_fijo) ?? '0',
      agregar_automatico: n(o.agregar_automatico),
      pedir_pin: n(o.pedir_pin),
      active: n(o.active),
      ba_ref: s(o.ba_ref),
      ba_label: s(o.ba_label),
      p_ref: s(o.p_ref),
      p_label: s(o.p_label),
      price: s(o.price),
      price_ttc: s(o.price_ttc),
      tva_tx: s(o.tva_tx),
    }));
  }

  /** Una comisión de la entidad, bloqueada para cambiarla. */
  async unaParaCambiar(
    tx: LegacyEjecutor,
    entidad: number,
    id: number,
  ): Promise<FilaComisionMetodo | null> {
    await tx.execute(
      sql`SELECT rowid FROM ${t('pos_comision_metodo_pago')} WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
    );
    return (await this.listar(entidad, false, tx)).find((c) => c.rowid === id) ?? null;
  }

  /** Otra comisión del mismo método de pago (la tabla tiene la clave única entity + fk_account). */
  async otraDelMetodo(
    tx: LegacyEjecutor,
    entidad: number,
    fkAccount: number,
    excepto: number,
  ): Promise<boolean> {
    const f = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('pos_comision_metodo_pago')}
           WHERE entity = ${entidad} AND fk_account = ${fkAccount} AND rowid <> ${excepto} FOR UPDATE`,
    );
    return f.length > 0;
  }

  async crear(
    tx: LegacyEjecutor,
    a: { entidad: number; idUsuario: number; ahora: string; datos: DatosComisionMetodo },
  ): Promise<number> {
    const d = a.datos;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('pos_comision_metodo_pago')} (entity, fk_account, fk_product, porcentaje,
        monto_fijo, agregar_automatico, pedir_pin, active, fk_user_creat, datec)
      VALUES (${a.entidad}, ${d.fkAccount}, ${d.fkProduct}, ${d.porcentaje}, ${d.montoFijo},
        ${d.agregarAutomatico ? 1 : 0}, ${d.pedirPin ? 1 : 0}, 1, ${a.idUsuario}, ${a.ahora})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    a: { entidad: number; id: number; idUsuario: number; datos: DatosComisionMetodo },
  ): Promise<void> {
    const d = a.datos;
    await tx.execute(sql`
      UPDATE ${t('pos_comision_metodo_pago')}
         SET fk_account = ${d.fkAccount}, fk_product = ${d.fkProduct}, porcentaje = ${d.porcentaje},
             monto_fijo = ${d.montoFijo}, agregar_automatico = ${d.agregarAutomatico ? 1 : 0},
             pedir_pin = ${d.pedirPin ? 1 : 0}, fk_user_modif = ${a.idUsuario}
       WHERE rowid = ${a.id} AND entity = ${a.entidad}`);
  }

  async ponerSiNo(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      id: number;
      idUsuario: number;
      columna: ColumnaSiNoComision;
      valor: boolean;
    },
  ): Promise<void> {
    if (!COLUMNAS_SI_NO.includes(a.columna)) throw new Error('Columna no permitida');
    await tx.execute(sql`
      UPDATE ${t('pos_comision_metodo_pago')}
         SET ${sql.raw(a.columna)} = ${a.valor ? 1 : 0}, fk_user_modif = ${a.idUsuario}
       WHERE rowid = ${a.id} AND entity = ${a.entidad}`);
  }

  async eliminar(tx: LegacyEjecutor, entidad: number, id: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('pos_comision_metodo_pago')} WHERE rowid = ${id} AND entity = ${entidad}`,
    );
  }

  /**
   * integrosposComisionMetodoMetodosPos: cuentas abiertas en la categoría "POS" o en sus hijas
   * (a cualquier profundidad), con efectivo (LIQ) primero.
   */
  async metodosPos(entidad: number): Promise<Array<{ id: number; code: string; metodo: string }>> {
    const f = await this.filas(
      this.db,
      sql`WITH RECURSIVE cats (rowid) AS (
            SELECT rowid FROM ${t('categorie')} WHERE label = 'POS'
            UNION SELECT c.rowid FROM ${t('categorie')} c INNER JOIN cats ON c.fk_parent = cats.rowid
          )
          SELECT DISTINCT ba.rowid, ba.ref, ba.label FROM ${t('bank_account')} ba
           INNER JOIN ${t('categorie_account')} ca ON ca.fk_account = ba.rowid
           WHERE ca.fk_categorie IN (SELECT rowid FROM cats)
             AND ba.clos = 0 AND ba.entity IN (${entidad})
           ORDER BY (ba.ref = 'LIQ') DESC, ba.label`,
    );
    return f.map((o) => ({ id: n(o.rowid), code: s(o.ref) ?? '', metodo: s(o.label) ?? '' }));
  }

  /** integrosposComisionMetodoServicios: servicios a la venta, por nombre. */
  async servicios(entidad: number): Promise<Array<{ id: number; label: string }>> {
    const f = await this.filas(
      this.db,
      sql`SELECT rowid, ref, label FROM ${t('product')}
           WHERE fk_product_type = 1 AND tosell = 1 AND entity IN (${entidad})
           ORDER BY label ASC`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: `${s(o.ref) ?? ''} - ${s(o.label) ?? ''}` }));
  }
}
