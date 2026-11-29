import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { sql, type SQL } from 'drizzle-orm';

type Fila = Record<string, unknown>;
const t = (nombre: string) => sql.raw(`\`${PREFIJO_LEGADO}${nombre}\``);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [resultado] = await tx.execute(consulta);
  return resultado as unknown as Fila[];
}

async function insertar(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [resultado] = await tx.execute(consulta);
  return (resultado as unknown as { insertId: number }).insertId;
}

export interface DatosProducto {
  ref: string;
  etiqueta: string;
  descripcion: unknown;
  precio: number;
  /** price_ttc del primer guardado (al editar es el precio con IVA tal cual). */
  precioConIva: number;
  iva: number;
  estadoVenta: unknown;
  estadoCompra: unknown;
}

export interface PrecioProducto {
  nivel: number;
  precio: number;
  precioConIva: number;
  precioMinimo: number;
  precioMinimoConIva: number;
  iva: number;
}

/** Alta y edición de productos desde el POS, con la corrección de stock (movimiento). */
@Injectable()
export class RegistroProductosRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async almacenExiste(id: number): Promise<boolean> {
    const f = await this.consultas.filas(
      `SELECT 1 FROM ${PREFIJO_LEGADO}entrepot WHERE rowid = ? LIMIT 1`,
      [id],
    );
    return f.length > 0;
  }

  /** Producto bloqueado (FOR UPDATE) con lo que necesita la edición y el stock. */
  async productoParaActualizar(tx: LegacyTx, id: number): Promise<Fila | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, price_ttc, tobatch, pmp, cost_price FROM ${t('product')} WHERE rowid = ${id} FOR UPDATE`,
    );
    return f ?? null;
  }

  async crear(tx: LegacyTx, d: DatosProducto): Promise<number> {
    // Igual que apipos: localtax1_tx = IVA (ver docs/pendientes-equipo.md).
    return insertar(
      tx,
      sql`INSERT INTO ${t('product')} (ref, entity, label, description, price, price_ttc, price_base_type, tva_tx, localtax1_tx, tosell, tobuy)
          VALUES (${d.ref}, 1, ${d.etiqueta}, ${d.descripcion}, ${d.precio}, ${d.precioConIva}, 'HT', ${d.iva}, ${d.iva}, ${d.estadoVenta}, ${d.estadoCompra})`,
    );
  }

  async actualizar(tx: LegacyTx, id: number, d: DatosProducto): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('product')} SET ref = ${d.ref}, label = ${d.etiqueta}, description = ${d.descripcion},
          price = ${d.precio}, price_ttc = ${d.precioConIva}, tva_tx = ${d.iva},
          tosell = ${d.estadoVenta}, tobuy = ${d.estadoCompra} WHERE rowid = ${id}`,
    );
  }

  async crearExtrafields(tx: LegacyTx, id: number, plantilla: number | null): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('product_extrafields')} (fk_object, fk_plantilla_contable) VALUES (${id}, ${plantilla})`,
    );
  }

  /** Publica el producto y, si hay, fija su plantilla contable (solo si ya tiene extrafields). */
  async publicar(tx: LegacyTx, id: number, plantilla: number | null): Promise<void> {
    await tx.execute(
      plantilla === null
        ? sql`UPDATE ${t('product_extrafields')} SET producto_publicado = 1 WHERE fk_object = ${id}`
        : sql`UPDATE ${t('product_extrafields')} SET producto_publicado = 1, fk_plantilla_contable = ${plantilla} WHERE fk_object = ${id}`,
    );
  }

  async reemplazarCodigos(
    tx: LegacyTx,
    id: number,
    codigos: string[],
    borrar: boolean,
    ahora: string,
  ) {
    if (borrar) await tx.execute(sql`DELETE FROM ${t('product_barcode')} WHERE fk_product = ${id}`);
    for (const codigo of codigos) {
      await tx.execute(
        sql`INSERT INTO ${t('product_barcode')} (fk_product, barcode, datec) VALUES (${id}, ${codigo}, ${ahora})`,
      );
    }
  }

  async registrarPrecio(tx: LegacyTx, id: number, p: PrecioProducto, ahora: string): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('product_price')} (fk_product, date_price, price_level, price, price_ttc, price_min, price_min_ttc, price_base_type, tva_tx)
          VALUES (${id}, ${ahora}, ${p.nivel}, ${p.precio}, ${p.precioConIva}, ${p.precioMinimo}, ${p.precioMinimoConIva}, 'HT', ${p.iva})`,
    );
  }

  async fijarPrecios(tx: LegacyTx, id: number, p: PrecioProducto): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('product')} SET price = ${p.precio}, price_ttc = ${p.precioConIva},
          price_min = ${p.precioMinimo}, price_min_ttc = ${p.precioMinimoConIva} WHERE rowid = ${id}`,
    );
  }

  /** Existencias del producto en todas las bodegas, bloqueadas, por rowid. */
  async stockParaActualizar(tx: LegacyTx, idProducto: number): Promise<Fila[]> {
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
      sentido: 0 | 1;
      idUsuario: number;
      etiqueta: string;
      codigo: string;
      precio: number;
    },
  ): Promise<number> {
    return insertar(
      tx,
      sql`INSERT INTO ${t('stock_mouvement')} (datem, fk_product, batch, eatby, sellby, fk_entrepot, value, type_mouvement, fk_user_author, label, inventorycode, price, fk_origin, origintype, fk_projet)
          VALUES (${m.fecha}, ${m.idProducto}, NULL, NULL, NULL, ${m.idAlmacen}, ${m.cantidad}, ${m.sentido}, ${m.idUsuario}, ${m.etiqueta}, ${m.codigo}, ${m.precio}, 0, '', 0)`,
    );
  }

  async sumarStock(tx: LegacyTx, idFila: number, cantidad: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('product_stock')} SET reel = reel + ${cantidad} WHERE rowid = ${idFila}`,
    );
  }

  async crearStock(
    tx: LegacyTx,
    idProducto: number,
    idAlmacen: number,
    cantidad: number,
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('product_stock')} (reel, fk_entrepot, fk_product) VALUES (${cantidad}, ${idAlmacen}, ${idProducto})`,
    );
  }

  /** PMP y product.stock (suma de bodegas); borra la fila de la bodega si quedó en 0. */
  async cerrarMovimiento(
    tx: LegacyTx,
    idProducto: number,
    idAlmacen: number,
    pmp: number,
    idMovimiento: number,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('product')} AS p SET pmp = ${pmp},
          stock = (SELECT SUM(ps.reel) FROM ${t('product_stock')} AS ps WHERE ps.fk_product = p.rowid)
          WHERE rowid = ${idProducto}`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('product_stock')} WHERE fk_product = ${idProducto} AND fk_entrepot = ${idAlmacen} AND reel = 0`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('stock_mouvement_extrafields')} (fk_object, tipo_causa) VALUES (${idMovimiento}, 'correccion')
          ON DUPLICATE KEY UPDATE tipo_causa = 'correccion'`,
    );
  }
}
