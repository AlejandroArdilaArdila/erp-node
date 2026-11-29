import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;

/**
 * Precios por evento de un proveedor (llx_integros_precio_evento_proveedor),
 * scope `resumenDeProveedor` de PrecioEventoProveedor (apipos), y las
 * categorías de sus productos.
 *
 * Modelo de lectura (como CatalogoPosRepositorio): el resumen junta en una
 * consulta el precio, el producto, sus códigos de barras y la existencia total,
 * con los alias de la consulta original.
 */
@Injectable()
export class PreciosEventoRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  resumenDeProveedor(idProveedor: number): Promise<Fila[]> {
    const pe = `${P}integros_precio_evento_proveedor`;
    const prod = `${P}product`;
    const ex = `${P}product_extrafields`;
    return this.consultas.filas(
      `SELECT
          ${prod}.rowid AS id_producto,
          ${prod}.ref AS referencia,
          ${prod}.label AS descripcion,
          COALESCE(
            (SELECT GROUP_CONCAT(b.barcode ORDER BY b.rowid SEPARATOR ', ')
               FROM ${P}product_barcode b WHERE b.fk_product = ${prod}.rowid),
            NULLIF(REPLACE(REPLACE(REPLACE(REPLACE(${ex}.codigo_barras, '[', ''), ']', ''), '"', ''), ',', ', '), '')
          ) AS codigos_barras,
          IFNULL((SELECT SUM(ps.reel) FROM ${P}product_stock ps WHERE ps.fk_product = ${prod}.rowid), 0) AS stock,
          ${pe}.embalaje AS embalaje,
          ${pe}.costo_evento AS costo_evento_unidad,
          ${pe}.costo_evento * ${pe}.embalaje AS precio_base_sin_iva,
          ${pe}.iva AS pct_iva,
          ${pe}.descuento AS pct_desc_proveedor,
          ${pe}.total_costo AS total_costo_con_iva,
          ${pe}.total_costo / (1 + ${pe}.iva / 100) AS costo_neto_sin_iva,
          ${pe}.precio_afiliado AS precio_afiliado_con_iva,
          ${pe}.precio_afiliado / (1 + ${pe}.iva / 100) AS precio_afiliado_sin_iva,
          ${pe}.ganancia_sin_iva AS ganancia_sin_iva,
          ${pe}.porcentaje_ganancia AS pct_ganancia,
          ${pe}.descuento_cliente AS pct_desc_cliente_sin_iva,
          ${pe}.estado AS estado,
          COALESCE(${pe}.fecha_modif, ${pe}.fecha_creacion) AS ultima_fecha
        FROM ${pe}
        INNER JOIN ${prod} ON ${prod}.rowid = ${pe}.fk_product
        LEFT JOIN ${ex} ON ${ex}.fk_object = ${prod}.rowid
        WHERE ${pe}.fk_soc = ?
        ORDER BY ${prod}.label ASC`,
      [idProveedor],
    );
  }

  /** fk_product distintos con precio por evento de ese proveedor. */
  async productosDeProveedor(idProveedor: number): Promise<number[]> {
    const filas = await this.consultas.filas(
      `SELECT fk_product FROM ${P}integros_precio_evento_proveedor WHERE fk_soc = ?`,
      [idProveedor],
    );
    return [...new Set(filas.map((f) => Number(f.fk_product)))];
  }

  /** Scope `deProductos` de Categoria: categorías de producto (type 0), por label. */
  categoriasDeProductos(ids: number[]): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.consultas.filas(
      `SELECT cp.fk_product AS id_producto, c.rowid AS id, c.label AS nombre
         FROM ${P}categorie c
         INNER JOIN ${P}categorie_product cp ON cp.fk_categorie = c.rowid
        WHERE c.type = 0 AND cp.fk_product IN (${ids.map(() => '?').join(', ')})
        ORDER BY c.label ASC`,
      ids,
    );
  }

  /** caracteristicas de product_extrafields por fk_object (la última fila gana, como pluck). */
  async caracteristicas(ids: number[]): Promise<Map<number, unknown>> {
    if (ids.length === 0) return new Map();
    const filas = await this.consultas.filas(
      `SELECT fk_object, caracteristicas FROM ${P}product_extrafields
        WHERE fk_object IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    return new Map(filas.map((f) => [Number(f.fk_object), f.caracteristicas]));
  }
}
