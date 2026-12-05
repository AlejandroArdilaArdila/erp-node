import { Inject, Injectable } from '@nestjs/common';
import {
  codigosBarraProducto,
  impuestosExtraProducto,
  LEGACY_DB,
  type LegacyDb,
  preciosProducto,
  stockProductos,
  productos,
  productosExtrafields,
} from '@erp/database';
import { and, asc, desc, eq, inArray, like, or, sql } from 'drizzle-orm';

/** Servicio (producto tipo 1) marcado como consignación y/o retiro de corresponsal. */
export interface ServicioCorresponsal {
  id: number;
  ref: string;
  etiqueta: string;
  consignacion: number | null;
  retiro: number | null;
}

/** Producto redimible por puntos. */
export interface ProductoPuntos {
  id: number;
  etiqueta: string;
  precio: number | null;
  cantidadPuntos: number | null;
  caracteristicas: string | null;
}

/** Acceso a llx_product. Solo lectura. */
@Injectable()
export class ProductosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** `label` de los productos con esos ids. */
  async etiquetasPorIds(ids: number[]): Promise<Array<{ id: number; etiqueta: string }>> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: productos.rowid, etiqueta: productos.label })
      .from(productos)
      .where(inArray(productos.rowid, ids));
  }

  /** Servicios (fk_product_type 1) con consignacion = 1 o retiro = 1, por label. */
  async serviciosCorresponsal(): Promise<ServicioCorresponsal[]> {
    return this.db
      .select({
        id: productos.rowid,
        ref: productos.ref,
        etiqueta: productos.label,
        consignacion: productosExtrafields.consignacion,
        retiro: productosExtrafields.retiro,
      })
      .from(productos)
      .innerJoin(productosExtrafields, eq(productosExtrafields.fkObject, productos.rowid))
      .where(
        and(
          eq(productos.fkProductType, 1),
          or(eq(productosExtrafields.consignacion, 1), eq(productosExtrafields.retiro, 1)),
        ),
      )
      .orderBy(asc(productos.label));
  }

  /**
   * Producto por referencia exacta; si no hay, por código de barras de
   * product_extrafields.codigo_barras (no de la tabla product_barcode).
   *
   * Corrige apipos (B14): codigo_barras es una lista JSON (`["16613","2990…"]`)
   * y apipos la comparaba con `=`, así que un código nunca coincidía. Aquí el
   * código se busca dentro de la lista (y se acepta también el texto exacto).
   */
  async paraPuntos(texto: string): Promise<ProductoPuntos | null> {
    const columnas = {
      id: productos.rowid,
      etiqueta: productos.label,
      precio: productos.price,
      cantidadPuntos: productosExtrafields.cantidadPuntos,
      caracteristicas: productosExtrafields.caracteristicas,
    };
    const [porRef] = await this.db
      .select(columnas)
      .from(productos)
      .leftJoin(productosExtrafields, eq(productosExtrafields.fkObject, productos.rowid))
      .where(eq(productos.ref, texto))
      .orderBy(asc(productos.rowid))
      .limit(1);
    if (porRef) return porRef;
    const [porCodigo] = await this.db
      .select(columnas)
      .from(productos)
      .innerJoin(productosExtrafields, eq(productosExtrafields.fkObject, productos.rowid))
      .where(
        or(
          eq(productosExtrafields.codigoBarras, texto),
          // IF(): JSON_CONTAINS falla con un valor que no es JSON; IF solo lo evalúa si lo es.
          sql`if(json_valid(${productosExtrafields.codigoBarras}), json_contains(${productosExtrafields.codigoBarras}, json_quote(${texto})), 0)`,
        ),
      )
      .orderBy(asc(productos.rowid))
      .limit(1);
    return porCodigo ?? null;
  }

  /** ref y label de los productos con esos ids. */
  async basicosPorIds(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: productos.rowid, ref: productos.ref, etiqueta: productos.label })
      .from(productos)
      .where(inArray(productos.rowid, ids));
  }

  /** Precios de la lista 1 de esos productos, del más reciente al más viejo. */
  async preciosLista1(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db
      .select({
        idProducto: preciosProducto.fkProduct,
        fecha: preciosProducto.datePrice,
        precio: preciosProducto.price,
        precioConIva: preciosProducto.priceTtc,
        porIva: preciosProducto.tvaTx,
        idAutor: preciosProducto.fkUserAuthor,
      })
      .from(preciosProducto)
      .where(and(inArray(preciosProducto.fkProduct, ids), eq(preciosProducto.priceLevel, 1)))
      .orderBy(desc(preciosProducto.datePrice), desc(preciosProducto.rowid));
  }

  /** Datos de los productos para el detalle de una factura (label, ref, lotes, código de barras). */
  async paraFactura(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db
      .select({
        id: productos.rowid,
        ref: productos.ref,
        etiqueta: productos.label,
        porLotes: productos.tobatch,
        codigoBarras: productosExtrafields.codigoBarras,
      })
      .from(productos)
      .leftJoin(productosExtrafields, eq(productosExtrafields.fkObject, productos.rowid))
      .where(inArray(productos.rowid, ids));
  }

  /** Impuestos adicionales de esos productos (activos o no), por rowid. */
  async impuestosExtra(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db
      .select({
        idProducto: impuestosExtraProducto.fkProduct,
        tipo: impuestosExtraProducto.fkType,
        estado: impuestosExtraProducto.estado,
        tarifa: impuestosExtraProducto.tarifa,
      })
      .from(impuestosExtraProducto)
      .where(inArray(impuestosExtraProducto.fkProduct, ids))
      .orderBy(asc(impuestosExtraProducto.rowid));
  }

  /** Existencias por almacén de esos productos, por rowid. */
  async stock(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db
      .select({
        idProducto: stockProductos.fkProduct,
        idAlmacen: stockProductos.fkEntrepot,
        cantidad: stockProductos.reel,
      })
      .from(stockProductos)
      .where(inArray(stockProductos.fkProduct, ids))
      .orderBy(asc(stockProductos.rowid));
  }

  /**
   * rowid de los productos cuyo label, descripción o ref contienen el texto, o
   * que tienen un código de barras (llx_product_barcode) que lo contiene.
   */
  async idsQueContienen(texto: string): Promise<number[]> {
    const patron = `%${texto}%`;
    const filas = await this.db
      .select({ id: productos.rowid })
      .from(productos)
      .where(
        or(
          like(productos.label, patron),
          like(productos.description, patron),
          like(productos.ref, patron),
          // IN y no EXISTS: Drizzle escribe las columnas sin tabla (ver listado de facturas).
          sql`${productos.rowid} IN (select ${codigosBarraProducto.fkProduct} from ${codigosBarraProducto} where ${codigosBarraProducto.barcode} like ${patron})`,
        ),
      );
    return filas.map((f) => f.id);
  }

  /** Productos por id o por ref, con lo que necesita un pedido. */
  async paraPedido(ids: number[], refs: string[]) {
    const condiciones = [
      ...(ids.length > 0 ? [inArray(productos.rowid, ids)] : []),
      ...(refs.length > 0 ? [inArray(productos.ref, refs)] : []),
    ];
    if (condiciones.length === 0) return [];
    return this.db
      .select({
        id: productos.rowid,
        ref: productos.ref,
        etiqueta: productos.label,
        descripcion: productos.description,
        precio: productos.price,
        precioConIva: productos.priceTtc,
        iva: productos.tvaTx,
        tipo: productos.fkProductType,
      })
      .from(productos)
      .where(or(...condiciones))
      .orderBy(asc(productos.rowid));
  }
}
