import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, productos, productosExtrafields } from '@erp/database';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';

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
}
