import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { formatearFechaHora } from '@erp/shared';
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
  idCondicion: number | null;
  idModo: number | null;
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
  refExterna: string;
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
      UNIX_TIMESTAMP(r.tms) AS modificada_epoch,
      DATE_FORMAT(r.date_valid, '%Y-%m-%d') AS validada,
      r.fk_statut, ${tipo === 'salida' ? sql`COALESCE(r.estado, 0)` : sql`0`} AS estado,
      ${dinero('r.total_ht')} AS total_ht, ${dinero('r.total_tva')} AS total_tva,
      ${dinero('r.localtax1')} AS localtax1, ${dinero('r.total_ttc')} AS total_ttc,
      r.fk_user_author, r.fk_user_valid, r.note_public, r.note_private,
      r.fk_cond_reglement, r.fk_mode_reglement`;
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
      // tms lo pone MySQL en su zona (UTC en el servidor): se lee como instante y va a hora local.
      modificada:
        n(f.modificada_epoch) > 0 ? formatearFechaHora(new Date(n(f.modificada_epoch) * 1000)) : '',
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
      idCondicion: nulo(f.fk_cond_reglement),
      idModo: nulo(f.fk_mode_reglement),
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
      sql`SELECT d.rowid, d.fk_product, d.label, d.description, d.product_type, d.detalle_lotes, d.ref_ext,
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
      refExterna: texto(f.ref_ext),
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

  // ── Crear y editar (EW4b2) ────────────────────────────────────────────────────────────

  /** Condiciones de pago activas (con su plazo) y modos de pago activos de la entidad. */
  async opciones(entity: number): Promise<{
    condiciones: CondicionRemision[];
    modos: Array<{ id: number; nombre: string }>;
  }> {
    const [condiciones, modos] = await Promise.all([
      this.filas(
        sql`SELECT rowid, libelle, type_cdr, nbjour, decalage FROM ${tabla('c_payment_term')}
            WHERE active = 1 AND entity IN (0, ${entity}) ORDER BY sortorder, rowid`,
      ),
      this.filas(
        sql`SELECT id, libelle FROM ${tabla('c_paiement')}
            WHERE active = 1 AND entity IN (0, ${entity}) ORDER BY libelle, id`,
      ),
    ]);
    return {
      condiciones: condiciones.map((f) => ({
        id: n(f.rowid),
        nombre: texto(f.libelle),
        tipo: n(f.type_cdr),
        dias: n(f.nbjour),
        desplazamiento: n(f.decalage),
      })),
      modos: modos.map((f) => ({ id: n(f.id), nombre: texto(f.libelle) })),
    };
  }

  /** Crea el borrador con ref «(PROV<id>)», como Remision::create. Devuelve el id. */
  async crear(tx: LegacyEjecutor, tipo: TipoRemision, d: CabeceraRemisionGuardar): Promise<number> {
    const c = TABLAS[tipo];
    const [r] = (await tx.execute(
      sql`INSERT INTO ${tabla(c.cabecera)}
            (ref, entity, type, fk_soc, datec, datef, ${raw(c.refTercero)}, note_public, note_private,
             fk_cond_reglement, fk_mode_reglement, date_lim_reglement, fk_user_author, fk_statut,
             situation_final, fk_incoterms, location_incoterms, fk_multicurrency,
             multicurrency_code, multicurrency_tx, retained_warranty,
             retained_warranty_fk_cond_reglement)
          VALUES ('(PROV)', ${d.entity}, 0, ${d.idTercero}, ${d.ahora}, ${d.fecha},
             ${d.refTercero}, ${d.notaPublica}, ${d.notaPrivada}, ${d.idCondicion ?? 0},
             ${d.idModo ?? 0}, ${d.vencimiento}, ${d.idUsuario}, 0, 0, 0, '', 0, ${d.moneda}, 1,
             0, 0)`,
    )) as unknown as [{ insertId: number }];
    const id = Number(r.insertId);
    await tx.execute(
      sql`UPDATE ${tabla(c.cabecera)} SET ref = ${`(PROV${id})`} WHERE rowid = ${id}`,
    );
    return id;
  }

  /** Cambia la cabecera del borrador. false si ya no estaba en borrador. */
  async cambiarCabecera(
    tx: LegacyEjecutor,
    tipo: TipoRemision,
    id: number,
    d: Omit<CabeceraRemisionGuardar, 'entity' | 'idUsuario' | 'ahora' | 'moneda'>,
  ): Promise<boolean> {
    const c = TABLAS[tipo];
    return (
      (await this.afectadas(
        tx,
        sql`UPDATE ${tabla(c.cabecera)}
            SET fk_soc = ${d.idTercero}, datef = ${d.fecha}, ${raw(c.refTercero)} = ${d.refTercero},
                note_public = ${d.notaPublica}, note_private = ${d.notaPrivada},
                fk_cond_reglement = ${d.idCondicion ?? 0}, fk_mode_reglement = ${d.idModo ?? 0},
                date_lim_reglement = ${d.vencimiento}
            WHERE rowid = ${id} AND fk_statut = 0`,
      )) > 0
    );
  }

  /** La línea de la remisión (para cambiarla), o null. */
  async linea(tx: LegacyEjecutor, tipo: TipoRemision, idRemision: number, idLinea: number) {
    const c = TABLAS[tipo];
    const [f] = await this.filas(
      sql`SELECT rowid, fk_product FROM ${tabla(c.detalle)}
          WHERE rowid = ${idLinea} AND ${raw(c.fk)} = ${idRemision} FOR UPDATE`,
      tx,
    );
    return f ? { id: n(f.rowid), idProducto: nulo(f.fk_product) } : null;
  }

  /** Inserta la línea, como saveNewLine de integros (rang 0, sin moneda extranjera). */
  async agregarLinea(
    tx: LegacyEjecutor,
    tipo: TipoRemision,
    idRemision: number,
    l: LineaRemisionGuardar,
    idUsuario: number,
  ): Promise<number> {
    const c = TABLAS[tipo];
    const [r] = (await tx.execute(
      sql`INSERT INTO ${tabla(c.detalle)}
            (${raw(c.fk)}, fk_product, ref_ext, description, vat_src_code, tva_tx, localtax1_tx,
             localtax1_type, localtax2_tx, localtax2_type, qty, remise_percent, subprice, total_ht,
             total_tva, total_ttc, product_type, info_bits, buy_price_ht, fk_warehouse, special_code,
             rang, fk_code_ventilation, fk_user_author, fk_user_modif, fk_multicurrency,
             multicurrency_code, multicurrency_subprice, multicurrency_total_ht,
             multicurrency_total_tva, multicurrency_total_ttc, detalle_lotes)
          VALUES (${idRemision}, ${l.idProducto}, ${l.refExterna}, ${l.descripcion}, ${l.iva},
             ${l.iva}, 0, 0, 0, 0, ${l.cantidad}, ${l.descuento}, ${l.precio}, ${l.totalSinIva},
             ${l.totalIva}, ${l.total}, ${l.tipoProducto}, 0, 0, 0, 0, 0, 0, ${idUsuario},
             ${idUsuario}, 0, ${l.moneda}, ${l.precio}, ${l.totalSinIva}, ${l.totalIva}, ${l.total},
             ${l.lotes})`,
    )) as unknown as [{ insertId: number }];
    return Number(r.insertId);
  }

  async cambiarLinea(
    tx: LegacyEjecutor,
    tipo: TipoRemision,
    idLinea: number,
    l: LineaRemisionGuardar,
    idUsuario: number,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${tabla(TABLAS[tipo].detalle)}
          SET fk_product = ${l.idProducto}, ref_ext = ${l.refExterna}, description = ${l.descripcion},
              vat_src_code = ${l.iva}, tva_tx = ${l.iva}, qty = ${l.cantidad},
              remise_percent = ${l.descuento}, subprice = ${l.precio}, total_ht = ${l.totalSinIva},
              total_tva = ${l.totalIva}, total_ttc = ${l.total}, product_type = ${l.tipoProducto},
              multicurrency_subprice = ${l.precio}, multicurrency_total_ht = ${l.totalSinIva},
              multicurrency_total_tva = ${l.totalIva}, multicurrency_total_ttc = ${l.total},
              fk_user_modif = ${idUsuario}, detalle_lotes = ${l.lotes}
          WHERE rowid = ${idLinea}`,
    );
  }

  async eliminarLinea(tx: LegacyEjecutor, tipo: TipoRemision, idLinea: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${tabla(TABLAS[tipo].detalle)} WHERE rowid = ${idLinea}`);
  }

  /**
   * Totales de la cabecera = suma de sus líneas.
   * Corrige integros: saveNewLine sumaba y restaba sobre los totales guardados, y al editar una
   * línea restaba un campo inexistente (`tva`), así que el IVA de la cabecera crecía en cada edición.
   */
  async recalcularTotales(tx: LegacyEjecutor, tipo: TipoRemision, id: number): Promise<void> {
    const c = TABLAS[tipo];
    await tx.execute(
      sql`UPDATE ${tabla(c.cabecera)} r
          JOIN (SELECT COALESCE(SUM(total_ht), 0) AS ht, COALESCE(SUM(total_tva), 0) AS tva,
                       COALESCE(SUM(total_ttc), 0) AS ttc
                FROM ${tabla(c.detalle)} WHERE ${raw(c.fk)} = ${id}) s
          SET r.total_ht = s.ht, r.total_tva = s.tva, r.total_ttc = s.ttc,
              r.multicurrency_total_ht = s.ht, r.multicurrency_total_tva = s.tva,
              r.multicurrency_total_ttc = s.ttc
          WHERE r.rowid = ${id}`,
    );
  }
}

export interface CondicionRemision {
  id: number;
  nombre: string;
  tipo: number;
  dias: number;
  desplazamiento: number;
}

export interface CabeceraRemisionGuardar {
  entity: number;
  idTercero: number;
  fecha: string;
  refTercero: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idCondicion: number | null;
  idModo: number | null;
  vencimiento: string;
  idUsuario: number;
  ahora: string;
  moneda: string;
}

/** Importes ya calculados, como texto decimal. */
export interface LineaRemisionGuardar {
  idProducto: number;
  tipoProducto: number;
  refExterna: string | null;
  descripcion: string;
  iva: string;
  cantidad: string;
  descuento: string;
  precio: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
  lotes: string | null;
  moneda: string;
}
