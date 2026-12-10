import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nulo = (v: unknown) => (v === null || v === undefined || Number(v) <= 0 ? null : Number(v));

export type TipoRemision = 'salida' | 'entrada';

/**
 * Tablas y columnas de cada tipo de remisión. Solo valores fijos de esta lista
 * entran como identificadores en el SQL (nunca texto de la petición).
 */
const TABLAS: Record<
  TipoRemision,
  { cabecera: string; detalle: string; fk: string; refTercero: string; factura: string }
> = {
  salida: {
    cabecera: 'integros_remision',
    detalle: 'integros_remisiondet',
    fk: 'fk_remision',
    refTercero: 'ref_client',
    factura: 'fk_facture',
  },
  entrada: {
    cabecera: 'integros_remision_fourn',
    detalle: 'integros_remision_fourn_det',
    fk: 'fk_remision_fourn',
    refTercero: 'ref_supplier',
    factura: 'fk_facture_fourn',
  },
};

const raw = (s: string) => sql.raw(s);
const tabla = (s: string) => sql.raw(`${PREFIJO_LEGADO}${s}`);

export interface RemisionFila {
  id: number;
  ref: string;
  refTercero: string;
  idTercero: number;
  idFactura: number | null;
  fecha: string;
  fechaLimite: string;
  creada: string;
  modificada: string;
  fkStatut: number;
  /** Solo salida: 1 si la bodega ya la despachó. */
  despachada: boolean;
  totalSinIva: string;
  iva: string;
  impoconsumo: string;
  total: string;
  idAutor: number | null;
  idValidador: number | null;
  validada: string;
  notaPublica: string;
  notaPrivada: string;
}

export interface LineaRemisionFila {
  id: number;
  idProducto: number | null;
  etiqueta: string;
  descripcion: string;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  total: string;
  esServicio: boolean;
  lotes: string;
}

/** Importes `double` del ERP clásico, leídos como texto decimal exacto. */
const dinero = (col: string) => raw(`CAST(COALESCE(${col}, 0) AS DECIMAL(24,8))`);

@Injectable()
export class RemisionesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, tx?: LegacyEjecutor): Promise<Fila[]> {
    const [resultado] = (await (tx ?? this.db).execute(consulta)) as unknown as [Fila[]];
    return resultado;
  }

  private async afectadas(tx: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = (await tx.execute(consulta)) as unknown as [{ affectedRows: number }];
    return r.affectedRows;
  }

  private columnas(tipo: TipoRemision): SQL {
    const c = TABLAS[tipo];
    return sql`r.rowid, r.ref, r.${raw(c.refTercero)} AS ref_tercero, r.fk_soc,
      r.${raw(c.factura)} AS fk_factura,
      DATE_FORMAT(r.datef, '%Y-%m-%d') AS fecha,
      DATE_FORMAT(r.date_lim_reglement, '%Y-%m-%d') AS fecha_limite,
      DATE_FORMAT(r.datec, '%Y-%m-%d %H:%i:%s') AS creada,
      DATE_FORMAT(r.tms, '%Y-%m-%d %H:%i:%s') AS modificada,
      DATE_FORMAT(r.date_valid, '%Y-%m-%d') AS validada,
      r.fk_statut, ${tipo === 'salida' ? sql`COALESCE(r.estado, 0)` : sql`0`} AS estado,
      ${dinero('r.total_ht')} AS total_ht, ${dinero('r.total_tva')} AS total_tva,
      ${dinero('r.localtax1')} AS localtax1, ${dinero('r.total_ttc')} AS total_ttc,
      r.fk_user_author, r.fk_user_valid, r.note_public, r.note_private`;
  }

  private remision(f: Fila): RemisionFila {
    return {
      id: n(f.rowid),
      ref: texto(f.ref),
      refTercero: texto(f.ref_tercero),
      idTercero: n(f.fk_soc),
      idFactura: nulo(f.fk_factura),
      fecha: texto(f.fecha),
      fechaLimite: texto(f.fecha_limite),
      creada: texto(f.creada),
      modificada: texto(f.modificada),
      validada: texto(f.validada),
      fkStatut: n(f.fk_statut),
      despachada: n(f.estado) === 1,
      totalSinIva: texto(f.total_ht),
      iva: texto(f.total_tva),
      impoconsumo: texto(f.localtax1),
      total: texto(f.total_ttc),
      idAutor: nulo(f.fk_user_author),
      idValidador: nulo(f.fk_user_valid),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
    };
  }

  /**
   * Remisiones de la entidad con fecha en el rango (inclusive), las más recientes primero.
   * Corrige integros: el ERP clásico unía pagos, campos de factura y transacciones DIAN
   * por el id de la remisión (no el de la factura), y no filtraba por entidad.
   */
  async listado(
    tipo: TipoRemision,
    entity: number,
    desde: string,
    hasta: string,
    limite: number,
  ): Promise<RemisionFila[]> {
    const filas = await this.filas(
      sql`SELECT ${this.columnas(tipo)}
          FROM ${tabla(TABLAS[tipo].cabecera)} r
          WHERE r.entity = ${entity} AND r.datef >= ${desde} AND r.datef <= ${hasta}
          ORDER BY r.datef DESC, r.rowid DESC LIMIT ${limite}`,
    );
    return filas.map((f) => this.remision(f));
  }

  async cabecera(tipo: TipoRemision, entity: number, id: number): Promise<RemisionFila | null> {
    const filas = await this.filas(
      sql`SELECT ${this.columnas(tipo)} FROM ${tabla(TABLAS[tipo].cabecera)} r
          WHERE r.rowid = ${id} AND r.entity = ${entity}`,
    );
    return filas[0] ? this.remision(filas[0]) : null;
  }

  async lineas(tipo: TipoRemision, id: number): Promise<LineaRemisionFila[]> {
    const c = TABLAS[tipo];
    const filas = await this.filas(
      sql`SELECT d.rowid, d.fk_product, d.label, d.description, d.product_type, d.detalle_lotes,
                 ${dinero('d.qty')} AS qty, ${dinero('d.subprice')} AS subprice,
                 ${dinero('d.remise_percent')} AS remise_percent, ${dinero('d.tva_tx')} AS tva_tx,
                 ${dinero('d.total_ht')} AS total_ht, ${dinero('d.total_ttc')} AS total_ttc
          FROM ${tabla(c.detalle)} d WHERE d.${raw(c.fk)} = ${id}
          ORDER BY d.rang, d.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idProducto: nulo(f.fk_product),
      etiqueta: texto(f.label),
      descripcion: texto(f.description),
      cantidad: texto(f.qty),
      precio: texto(f.subprice),
      descuento: texto(f.remise_percent),
      iva: texto(f.tva_tx),
      totalSinIva: texto(f.total_ht),
      total: texto(f.total_ttc),
      esServicio: n(f.product_type) === 1,
      lotes: texto(f.detalle_lotes),
    }));
  }

  /** Lo necesario para cambiar el estado, bloqueando la remisión (FOR UPDATE). */
  async paraCambiar(
    tx: LegacyEjecutor,
    tipo: TipoRemision,
    entity: number,
    id: number,
  ): Promise<{
    id: number;
    ref: string;
    idTercero: number;
    fkStatut: number;
    idFactura: number | null;
    lineas: number;
  } | null> {
    const c = TABLAS[tipo];
    const filas = await this.filas(
      sql`SELECT r.rowid, r.ref, r.fk_soc, r.fk_statut, r.${raw(c.factura)} AS fk_factura
          FROM ${tabla(c.cabecera)} r WHERE r.rowid = ${id} AND r.entity = ${entity} FOR UPDATE`,
      tx,
    );
    const f = filas[0];
    if (!f) return null;
    const [cuenta] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${tabla(c.detalle)} WHERE ${raw(c.fk)} = ${id}`,
      tx,
    );
    return {
      id: n(f.rowid),
      ref: texto(f.ref),
      idTercero: n(f.fk_soc),
      fkStatut: n(f.fk_statut),
      idFactura: nulo(f.fk_factura),
      lineas: n(cuenta?.n),
    };
  }

  /** Referencias de la entidad que cumplen el patrón de la máscara (para el consecutivo). */
  async refs(tx: LegacyEjecutor, tipo: TipoRemision, entity: number, like: string) {
    const filas = await this.filas(
      sql`SELECT ref FROM ${tabla(TABLAS[tipo].cabecera)} WHERE ref LIKE ${like} AND entity = ${entity}`,
      tx,
    );
    return filas.map((f) => texto(f.ref));
  }

  /** Borrador → validada con su número definitivo. false si ya no estaba en borrador. */
  async validar(
    tx: LegacyEjecutor,
    tipo: TipoRemision,
    id: number,
    ref: string,
    idUsuario: number,
    ahora: string,
  ): Promise<boolean> {
    return (
      (await this.afectadas(
        tx,
        sql`UPDATE ${tabla(TABLAS[tipo].cabecera)}
            SET ref = ${ref}, fk_statut = 1, fk_user_valid = ${idUsuario}, date_valid = ${ahora}
            WHERE rowid = ${id} AND fk_statut = 0`,
      )) > 0
    );
  }

  /** Borra el borrador y sus líneas. false si ya no estaba en borrador. */
  async eliminar(tx: LegacyEjecutor, tipo: TipoRemision, id: number): Promise<boolean> {
    const c = TABLAS[tipo];
    await tx.execute(sql`DELETE FROM ${tabla(c.detalle)} WHERE ${raw(c.fk)} = ${id}`);
    return (
      (await this.afectadas(
        tx,
        sql`DELETE FROM ${tabla(c.cabecera)} WHERE rowid = ${id} AND fk_statut = 0`,
      )) > 0
    );
  }
}
