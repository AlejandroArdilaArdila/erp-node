import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { sql, type SQL } from 'drizzle-orm';
import { marcarStockTienda } from '@erp/domain/tienda-en-linea';

type Fila = Record<string, unknown>;
const t = (nombre: string) => sql.raw(`\`${PREFIJO_LEGADO}${nombre}\``);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [resultado] = await tx.execute(consulta);
  return resultado as unknown as Fila[];
}

/** Movimientos de stock (llx_stock_mouvement) y existencias por bodega (llx_product_stock). */
@Injectable()
export class MovimientosStockRepositorio {
  /** Stock pendiente para la tienda en línea (trigger STOCK_MOVEMENT de integrosecommerce). */
  async marcarStockTienda(tx: LegacyTx, idProducto: number): Promise<void> {
    await marcarStockTienda(
      {
        filas: (texto) => filas(tx, sql.raw(texto)),
        ejecutar: (texto) => tx.execute(sql.raw(texto)),
      },
      PREFIJO_LEGADO,
      [idProducto],
    );
  }

  /** Producto bloqueado (FOR UPDATE): PMP, costo y si va por lotes. */
  async productoBloqueado(tx: LegacyTx, idProducto: number): Promise<Fila | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, pmp, cost_price, tobatch FROM ${t('product')} WHERE rowid = ${idProducto} FOR UPDATE`,
    );
    return f ?? null;
  }

  /** Cuántos movimientos tiene un documento (origintype / fk_origin). */
  async deOrigen(tx: LegacyTx, tipo: string, id: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS n FROM ${t('stock_mouvement')} WHERE origintype = ${tipo} AND fk_origin = ${id}`,
    );
    return Number(f?.n ?? 0);
  }

  /** Neto movido con un código (inventorycode) por producto y bodega; solo los distintos de 0. */
  async netoPorCodigo(tx: LegacyTx, codigo: string): Promise<Fila[]> {
    return filas(
      tx,
      sql`SELECT fk_product, fk_entrepot, CAST(SUM(value) AS CHAR) AS neto
          FROM ${t('stock_mouvement')} WHERE inventorycode = ${codigo}
          GROUP BY fk_product, fk_entrepot HAVING SUM(value) <> 0
          ORDER BY fk_product, fk_entrepot`,
    );
  }

  /** ¿Hay algún movimiento con ese código (inventorycode)? */
  async hayConCodigo(tx: LegacyTx, codigo: string): Promise<boolean> {
    const r = await filas(
      tx,
      sql`SELECT 1 AS si FROM ${t('stock_mouvement')} WHERE inventorycode = ${codigo} LIMIT 1`,
    );
    return r.length > 0;
  }

  /** Existencias del producto en todas las bodegas, bloqueadas, por rowid. */
  existenciasBloqueadas(tx: LegacyTx, idProducto: number): Promise<Fila[]> {
    return filas(
      tx,
      sql`SELECT rowid, fk_entrepot, reel FROM ${t('product_stock')} WHERE fk_product = ${idProducto} ORDER BY rowid FOR UPDATE`,
    );
  }

  async insertarMovimiento(
    tx: LegacyTx,
    m: {
      fecha: string;
      idProducto: number;
      idAlmacen: number;
      cantidad: number;
      sentido: 0 | 1 | 2 | 3;
      idUsuario: number;
      etiqueta: string;
      codigo: string | null;
      precio: number;
      origen: { tipo: string; id: number };
      lote?: string | null;
    },
  ): Promise<number> {
    const [resultado] = await tx.execute(
      sql`INSERT INTO ${t('stock_mouvement')} (datem, fk_product, batch, eatby, sellby, fk_entrepot, value, type_mouvement, fk_user_author, label, inventorycode, price, fk_origin, origintype, fk_projet)
          VALUES (${m.fecha}, ${m.idProducto}, ${m.lote ?? null}, NULL, NULL, ${m.idAlmacen}, ${m.cantidad}, ${m.sentido}, ${m.idUsuario}, ${m.etiqueta}, ${m.codigo}, ${m.precio}, ${m.origen.id}, ${m.origen.tipo}, 0)`,
    );
    return (resultado as unknown as { insertId: number }).insertId;
  }

  async sumarExistencia(tx: LegacyTx, idFila: number, cantidad: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('product_stock')} SET reel = reel + ${cantidad} WHERE rowid = ${idFila}`,
    );
  }

  async crearExistencia(tx: LegacyTx, idProducto: number, idAlmacen: number, cantidad: number) {
    await tx.execute(
      sql`INSERT INTO ${t('product_stock')} (reel, fk_entrepot, fk_product) VALUES (${cantidad}, ${idAlmacen}, ${idProducto})`,
    );
  }

  /** PMP y product.stock (suma de bodegas); borra la fila de la bodega si quedó en 0; causa (si hay). */
  async cerrarMovimiento(
    tx: LegacyTx,
    idProducto: number,
    idAlmacen: number,
    pmp: number,
    idMovimiento: number,
    causa: string | null,
  ) {
    await tx.execute(
      sql`UPDATE ${t('product')} AS p SET pmp = ${pmp},
          stock = (SELECT SUM(ps.reel) FROM ${t('product_stock')} AS ps WHERE ps.fk_product = p.rowid)
          WHERE rowid = ${idProducto}`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('product_stock')} WHERE fk_product = ${idProducto} AND fk_entrepot = ${idAlmacen} AND reel = 0`,
    );
    if (causa === null) return;
    await tx.execute(
      sql`INSERT INTO ${t('stock_mouvement_extrafields')} (fk_object, tipo_causa) VALUES (${idMovimiento}, ${causa})
          ON DUPLICATE KEY UPDATE tipo_causa = ${causa}`,
    );
  }
}
