import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Lo que se necesita de la promoción para editar sus productos. */
export interface PromocionProductos {
  id: number;
  status: number;
  /** discount_type. */
  tipo: number;
  /** discount_type_promotion (null en promociones viejas). */
  tipoDescuento: number | null;
  /** selected_suppliers: 1 todos, 2 categorías, 3 elegidos. */
  proveedores: number;
}

export interface ProductoBuscado {
  idProducto: number;
  ref: string;
  nombre: string;
  /** Precio sin IVA (texto decimal). */
  precio: string;
  enPaso4: boolean;
  enPaso5: boolean;
}

/** Fila del paso 5 de un producto (null si el producto no está en el paso 5). */
export interface FilaPaso5 {
  idProducto: number;
  ref: string;
  precio: string;
  idFila: number | null;
  tipoDescuento: number | null;
  descuento: string | null;
  cantidadMaxima: string | null;
  cantidadMinima: string | null;
  aplicaPack: boolean;
}

/** Columnas del paso 4 que se editan una a una (actualizarProductosPromo). */
export type ColumnaPaso4 =
  'cantidad_compra' | 'cantidad_regalo' | 'cantidad_maxima_regalo' | 'descuento';

/** Fila de llx_integros_promociones_products_audit: [producto, acción, campo, antes, después]. */
export type AuditoriaProducto = [number, string, string | null, string | null, string | null];

/**
 * Productos de una promoción: paso 4 (llx_integros_promociones_products y sus regalos) y paso 5
 * (llx_integros_promociones_products_descuento), con su auditoría de productos.
 */
@Injectable()
export class PromocionesProductosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = (await ej.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  async promocion(
    ej: LegacyEjecutor,
    id: number,
    bloquear = false,
  ): Promise<PromocionProductos | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, status, discount_type, discount_type_promotion, selected_suppliers
          FROM ${t('integros_promociones')} WHERE rowid = ${id} ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      status: n(f.status),
      tipo: n(f.discount_type),
      tipoDescuento: f.discount_type_promotion === null ? null : n(f.discount_type_promotion),
      proveedores: n(f.selected_suppliers),
    };
  }

  /**
   * Búsqueda de productos para agregar (referencia o código de barras que empiezan por el texto, o
   * nombre que lo contiene), con la regla de proveedores de la promoción (joinsProveedoresPromo de
   * integros: 2 = proveedores de sus categorías, 3 = sus proveedores).
   */
  async buscar(p: PromocionProductos, texto_: string, limite: number): Promise<ProductoBuscado[]> {
    const like = `${texto_.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const contiene = `%${texto_.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const proveedor =
      p.proveedores === 2
        ? sql`AND EXISTS (SELECT 1 FROM ${t('product_fournisseur_price')} pfp
                JOIN ${t('categorie_fournisseur')} cf ON cf.fk_soc = pfp.fk_soc
                JOIN ${t('integros_promociones_categories_suppliers')} pcs
                  ON pcs.fk_category = cf.fk_categorie AND pcs.fk_prom = ${p.id}
                WHERE pfp.fk_product = pr.rowid)`
        : p.proveedores === 3
          ? sql`AND EXISTS (SELECT 1 FROM ${t('product_fournisseur_price')} pfp
                  JOIN ${t('integros_promociones_suppliers')} pps
                    ON pps.fk_soc = pfp.fk_soc AND pps.fk_prom = ${p.id}
                  WHERE pfp.fk_product = pr.rowid)`
          : sql``;
    const filas = await this.filas(
      this.db,
      sql`SELECT pr.rowid, pr.ref, pr.label, CAST(pr.price AS DECIMAL(24,2)) AS price,
                 EXISTS (SELECT 1 FROM ${t('integros_promociones_products')} pp
                         WHERE pp.fk_prom = ${p.id} AND pp.fk_product = pr.rowid) AS en4,
                 EXISTS (SELECT 1 FROM ${t('integros_promociones_products_descuento')} pd
                         WHERE pd.fk_prom = ${p.id} AND pd.fk_product = pr.rowid) AS en5
          FROM ${t('product')} pr
          WHERE (pr.ref LIKE ${like} OR pr.barcode LIKE ${like} OR pr.label LIKE ${contiene})
            ${proveedor}
          ORDER BY (pr.ref = ${texto_} OR pr.barcode = ${texto_}) DESC, pr.ref
          LIMIT ${limite}`,
    );
    return filas.map((f) => ({
      idProducto: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      precio: texto(f.price) ?? '0',
      enPaso4: n(f.en4) === 1,
      enPaso5: n(f.en5) === 1,
    }));
  }

  /** Productos que existen, con su ref y su precio sin IVA. */
  async productos(
    ej: LegacyEjecutor,
    ids: number[],
  ): Promise<Map<number, { ref: string; nombre: string; precio: string }>> {
    if (!ids.length) return new Map();
    const filas = await this.filas(
      ej,
      sql`SELECT rowid, ref, label, price FROM ${t('product')} WHERE rowid IN (${lista(ids)})`,
    );
    return new Map(
      filas.map((f) => [
        n(f.rowid),
        { ref: texto(f.ref) ?? '', nombre: texto(f.label) ?? '', precio: texto(f.price) ?? '0' },
      ]),
    );
  }

  async enPaso4(ej: LegacyEjecutor, id: number): Promise<Set<number>> {
    const filas = await this.filas(
      ej,
      sql`SELECT fk_product FROM ${t('integros_promociones_products')} WHERE fk_prom = ${id}`,
    );
    return new Set(filas.map((f) => n(f.fk_product)));
  }

  async enPaso5(ej: LegacyEjecutor, id: number): Promise<Set<number>> {
    const filas = await this.filas(
      ej,
      sql`SELECT fk_product FROM ${t('integros_promociones_products_descuento')} WHERE fk_prom = ${id}`,
    );
    return new Set(filas.map((f) => n(f.fk_product)));
  }

  /**
   * Productos que ya están en el paso 4 de otra promoción activa con fechas que se cruzan (las de
   * tipo 4 no chocan en el paso 4). Producto → código de la otra promoción.
   */
  async crucesPaso4(tx: LegacyEjecutor, id: number, ids: number[]): Promise<Map<number, string>> {
    if (!ids.length) return new Map();
    const filas = await this.filas(
      tx,
      sql`SELECT pp2.fk_product, MIN(p2.code) AS code
          FROM ${t('integros_promociones_products')} pp2
          JOIN ${t('integros_promociones')} p2 ON p2.rowid = pp2.fk_prom
          JOIN ${t('integros_promociones')} p1 ON p1.rowid = ${id}
          WHERE pp2.fk_product IN (${lista(ids)}) AND pp2.fk_prom != ${id} AND p2.status = 2
            AND p1.discount_type != 4 AND p2.discount_type != 4
            AND p1.date_start <= p2.date_end AND p1.date_end >= p2.date_start
          GROUP BY pp2.fk_product`,
    );
    return new Map(filas.map((f) => [n(f.fk_product), texto(f.code) ?? '']));
  }

  async agregarPaso4(tx: LegacyEjecutor, id: number, ids: number[]): Promise<void> {
    for (const idProducto of ids) {
      await tx.execute(
        sql`INSERT INTO ${t('integros_promociones_products')} (fk_prom, fk_product) VALUES (${id}, ${idProducto})`,
      );
    }
  }

  /** Quita productos del paso 4 con sus regalos (integros dejaba los regalos huérfanos). */
  async quitarPaso4(tx: LegacyEjecutor, id: number, ids: number[]): Promise<void> {
    if (!ids.length) return;
    await tx.execute(sql`
      DELETE r FROM ${t('integros_promociones_products_regalos')} r
      JOIN ${t('integros_promociones_products')} pp ON pp.rowid = r.fk_pp
      WHERE pp.fk_prom = ${id} AND pp.fk_product IN (${lista(ids)})`);
    await tx.execute(sql`
      DELETE FROM ${t('integros_promociones_products')}
      WHERE fk_prom = ${id} AND fk_product IN (${lista(ids)})`);
  }

  /** Valor actual de una columna del paso 4 (undefined si el producto no está). */
  async valorPaso4(
    tx: LegacyEjecutor,
    id: number,
    idProducto: number,
    columna: ColumnaPaso4,
  ): Promise<string | null | undefined> {
    const [f] = await this.filas(
      tx,
      sql`SELECT ${sql.raw(columna)} AS v FROM ${t('integros_promociones_products')}
          WHERE fk_prom = ${id} AND fk_product = ${idProducto} LIMIT 1`,
    );
    return f ? texto(f.v) : undefined;
  }

  async actualizarPaso4(
    tx: LegacyEjecutor,
    id: number,
    idProducto: number,
    columna: ColumnaPaso4,
    valor: string | number | null,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_promociones_products')} SET ${sql.raw(columna)} = ${valor}
      WHERE fk_prom = ${id} AND fk_product = ${idProducto}`);
  }

  /** rowid de la fila del paso 4 (fk_pp de los regalos) o null. */
  async filaPaso4(tx: LegacyEjecutor, id: number, idProducto: number): Promise<number | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integros_promociones_products')}
          WHERE fk_prom = ${id} AND fk_product = ${idProducto} ORDER BY rowid LIMIT 1`,
    );
    return f ? n(f.rowid) : null;
  }

  /** Cantidad actual del regalo (null si no es regalo de esa fila). */
  async regalo(tx: LegacyEjecutor, fkPp: number, idRegalo: number): Promise<number | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT cantidad_regalo FROM ${t('integros_promociones_products_regalos')}
          WHERE fk_pp = ${fkPp} AND fk_product = ${idRegalo} LIMIT 1`,
    );
    return f ? n(f.cantidad_regalo) : null;
  }

  async ponerRegalo(
    tx: LegacyEjecutor,
    fkPp: number,
    idRegalo: number,
    cantidad: number,
  ): Promise<void> {
    await tx.execute(sql`
      DELETE FROM ${t('integros_promociones_products_regalos')}
      WHERE fk_pp = ${fkPp} AND fk_product = ${idRegalo}`);
    await tx.execute(sql`
      INSERT INTO ${t('integros_promociones_products_regalos')} (fk_pp, fk_product, cantidad_regalo)
      VALUES (${fkPp}, ${idRegalo}, ${cantidad})`);
  }

  async cantidadRegalo(
    tx: LegacyEjecutor,
    fkPp: number,
    idRegalo: number,
    cantidad: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_promociones_products_regalos')} SET cantidad_regalo = ${cantidad}
      WHERE fk_pp = ${fkPp} AND fk_product = ${idRegalo}`);
  }

  async quitarRegalo(tx: LegacyEjecutor, fkPp: number, idRegalo: number): Promise<void> {
    await tx.execute(sql`
      DELETE FROM ${t('integros_promociones_products_regalos')}
      WHERE fk_pp = ${fkPp} AND fk_product = ${idRegalo}`);
  }

  /**
   * Estado del paso 5 de los productos pedidos (los que existen). Sin FOR UPDATE: la promoción ya
   * está bloqueada y eso serializa los cambios de sus productos.
   */
  async filasPaso5(tx: LegacyEjecutor, id: number, ids: number[]): Promise<FilaPaso5[]> {
    if (!ids.length) return [];
    const filas = await this.filas(
      tx,
      sql`SELECT p.rowid, p.ref, p.price, pd.rowid AS idd, pd.tipo_descuento, pd.descuento,
                 pd.cantidad_maxima, pd.cantidad_minima, pd.aplica_pack
          FROM ${t('product')} p
          LEFT JOIN ${t('integros_promociones_products_descuento')} pd
            ON pd.fk_product = p.rowid AND pd.fk_prom = ${id}
          WHERE p.rowid IN (${lista(ids)}) ORDER BY p.rowid`,
    );
    return filas.map((f) => ({
      idProducto: n(f.rowid),
      ref: texto(f.ref) ?? '',
      precio: texto(f.price) ?? '0',
      idFila: f.idd === null || f.idd === undefined ? null : n(f.idd),
      tipoDescuento: f.tipo_descuento === null ? null : n(f.tipo_descuento),
      descuento: texto(f.descuento),
      cantidadMaxima: texto(f.cantidad_maxima),
      cantidadMinima: texto(f.cantidad_minima),
      aplicaPack: n(f.aplica_pack) === 1,
    }));
  }

  async insertarPaso5(
    tx: LegacyEjecutor,
    id: number,
    idProducto: number,
    v: {
      tipo: number | null;
      descuento: string | null;
      maxima: string | null;
      minima: string | null;
      pack: number;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_promociones_products_descuento')}
        (fk_prom, fk_product, tipo_descuento, descuento, cantidad_maxima, cantidad_minima, aplica_pack)
      VALUES (${id}, ${idProducto}, ${v.tipo}, ${v.descuento}, ${v.maxima}, ${v.minima}, ${v.pack})`);
  }

  async actualizarPaso5(
    tx: LegacyEjecutor,
    idFila: number,
    sets: Partial<{
      tipo: number | null;
      descuento: string | null;
      maxima: string | null;
      minima: string | null;
      pack: number;
    }>,
  ): Promise<void> {
    const partes: SQL[] = [];
    if ('tipo' in sets) partes.push(sql`tipo_descuento = ${sets.tipo}`);
    if ('descuento' in sets) partes.push(sql`descuento = ${sets.descuento}`);
    if ('maxima' in sets) partes.push(sql`cantidad_maxima = ${sets.maxima}`);
    if ('minima' in sets) partes.push(sql`cantidad_minima = ${sets.minima}`);
    if ('pack' in sets) partes.push(sql`aplica_pack = ${sets.pack}`);
    if (!partes.length) return;
    await tx.execute(sql`
      UPDATE ${t('integros_promociones_products_descuento')} SET ${sql.join(partes, sql`, `)}
      WHERE rowid = ${idFila}`);
  }

  async quitarPaso5(tx: LegacyEjecutor, idFila: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_promociones_products_descuento')} WHERE rowid = ${idFila}`,
    );
  }

  /**
   * registrarAuditoriaProductos de integros (vacío → NULL). Corrige integros: recortaba todo a 250
   * caracteres, pero `accion` es varchar(20) y `campo` varchar(60); con STRICT_TRANS_TABLES un
   * "Cantidad regalo: REF - nombre" largo hacía fallar el INSERT y la auditoría se perdía.
   */
  async auditar(
    tx: LegacyEjecutor,
    id: number,
    idUsuario: number,
    ahora: string,
    filas: AuditoriaProducto[],
  ): Promise<void> {
    const q = (v: string | null, largo = 250) =>
      v === null || v === '' ? null : [...v].slice(0, largo).join('');
    for (let i = 0; i < filas.length; i += 200) {
      const lote = filas.slice(i, i + 200);
      await tx.execute(sql`
        INSERT INTO ${t('integros_promociones_products_audit')}
          (fk_prom, fk_product, accion, campo, valor_anterior, valor_nuevo, fk_user, datec)
        VALUES ${sql.join(
          lote.map(
            ([p, accion, campo, antes, despues]) =>
              sql`(${id}, ${p || null}, ${q(accion, 20)}, ${q(campo, 60)}, ${q(antes)}, ${q(despues)}, ${idUsuario || null}, ${ahora})`,
          ),
          sql`, `,
        )}`);
    }
  }
}
