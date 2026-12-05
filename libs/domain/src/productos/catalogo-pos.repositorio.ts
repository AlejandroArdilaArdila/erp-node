import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;

/** Filtros de la búsqueda de productos del POS (buscarProductos de apipos). */
export interface FiltroCatalogo {
  porCodigoBarras: string;
  porRefODescripcion: string;
  ref: string;
  codigoBarras: string;
  limite: number | null;
  /** Buscar el código como Ref de un pack (product_packs.ref). */
  porPack: boolean;
}

/** Fila de producto con sus códigos de barras, impuestos activos y precios por nivel. */
export type ProductoConRelaciones = Fila & {
  barcodes: unknown[];
  impuestosExtra: Fila[];
  precios: Fila[];
};

const marcadores = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/**
 * Consultas del catálogo del POS (búsqueda de productos, promociones y
 * validación de ref/códigos de barras). Es una consulta de LECTURA compuesta:
 * replica el SQL de apipos, que en una sola consulta junta producto, stock,
 * precios, impuestos, proveedor (tercero) y variantes. Usa ConsultasPdoLegado
 * para que los tipos sean los de PDO. Ver docs/pendientes-equipo.md (deuda:
 * lee tablas de terceros, inventario y contabilidad).
 */
@Injectable()
export class CatalogoPosRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /** Nivel de precio del cliente (societe_prices más reciente), o null. */
  async nivelDeCliente(idCliente: number): Promise<unknown> {
    const [fila] = await this.consultas.filas(
      `SELECT price_level FROM ${P}societe_prices WHERE fk_soc = ? ORDER BY rowid DESC LIMIT 1`,
      [idCliente],
    );
    return fila?.price_level ?? null;
  }

  /** Fase 1 y 2 de buscarProductos (apipos): rowid filtrados y luego la fila completa. */
  async buscar(f: FiltroCatalogo, conCaracteristicas: boolean): Promise<Fila[]> {
    const condiciones = ['pe.producto_publicado = 1'];
    const valores: unknown[] = [];
    if (f.porCodigoBarras !== '' && f.porPack) {
      condiciones.push(
        `EXISTS (SELECT 1 FROM ${P}product_packs pk2 WHERE pk2.fk_product = p.rowid AND pk2.ref = ?)`,
      );
      valores.push(f.porCodigoBarras);
    } else if (f.porCodigoBarras !== '') {
      condiciones.push(
        `(p.ref = ? OR EXISTS (SELECT 1 FROM ${P}product_barcode pb2 WHERE pb2.fk_product = p.rowid AND pb2.barcode = ?))`,
      );
      valores.push(f.porCodigoBarras, f.porCodigoBarras);
    } else if (f.porRefODescripcion !== '') {
      condiciones.push('(p.ref LIKE ? OR p.label LIKE ?)');
      valores.push(`%${f.porRefODescripcion}%`, `%${f.porRefODescripcion}%`);
    }
    if (f.ref !== '') {
      condiciones.push('p.ref = ?');
      valores.push(f.ref);
    } else if (f.codigoBarras !== '' && f.porPack) {
      condiciones.push(
        `EXISTS (SELECT 1 FROM ${P}product_packs pk3 WHERE pk3.fk_product = p.rowid AND pk3.ref = ?)`,
      );
      valores.push(f.codigoBarras);
    } else if (f.codigoBarras !== '') {
      condiciones.push(
        `EXISTS (SELECT 1 FROM ${P}product_barcode pb3 WHERE pb3.fk_product = p.rowid AND pb3.barcode = ?)`,
      );
      valores.push(f.codigoBarras);
    }
    if (f.limite !== null) valores.push(f.limite);
    const ids = (
      await this.consultas.filas(
        `SELECT p.rowid FROM ${P}product p
         INNER JOIN ${P}product_extrafields pe ON pe.fk_object = p.rowid
         WHERE ${condiciones.join(' AND ')}
         ORDER BY p.rowid ASC ${f.limite !== null ? 'LIMIT ?' : ''}`,
        valores,
      )
    ).map((r) => r.rowid);
    if (ids.length === 0) return [];

    return this.consultas.filas(
      `SELECT
         p.rowid, p.ref, p.label, p.description, p.price, p.price_ttc, p.price_min, p.price_min_ttc,
         p.tva_tx, p.localtax1_tx, p.fk_product_type, p.cost_price,
         p.tosell, p.tobuy, p.fk_default_warehouse,
         p.weight, p.weight_units, p.length, p.length_units, p.width, p.width_units,
         p.height, p.height_units, p.surface, p.surface_units, p.volume, p.volume_units,
         pe.Descuento AS descuento_raw, pe.cantidad_puntos, pe.producto_puntos, pe.venta_gramos, pe.venta_precio,
         pe.venta_cantidad, pe.descuento_global, pe.fk_plantilla_contable, pe.imagen_principal,
         pe.resumen_cierre_caja, pe.base_retencion_venta, pe.tarifa_retencion_venta,
         ${conCaracteristicas ? 'pe.caracteristicas' : 'NULL'} AS caracteristicas,
         (SELECT ipp.precio_venta FROM ${P}integros_productos_precios ipp
           WHERE ipp.id_producto = p.rowid AND ipp.estado != 4
           ORDER BY ipp.rowid DESC LIMIT 1) AS precio_venta_pum,
         (SELECT JSON_ARRAYAGG(JSON_OBJECT('idAlmacen', ps.fk_entrepot, 'almacen', e.ref, 'cantidad', ps.reel))
           FROM ${P}product_stock ps
           LEFT JOIN ${P}entrepot e ON e.rowid = ps.fk_entrepot
           WHERE ps.fk_product = p.rowid) AS stock_json,
         (SELECT JSON_ARRAYAGG(barcode) FROM ${P}product_barcode WHERE fk_product = p.rowid) AS barcodes_json,
         (SELECT JSON_ARRAYAGG(JSON_OBJECT('ref', ref, 'unidades', unidades, 'precio', precio, 'precio_minimo', precio_minimo))
           FROM ${P}product_packs WHERE fk_product = p.rowid ORDER BY unidades) AS packs_json,
         (SELECT JSON_ARRAYAGG(JSON_OBJECT('fk_type', fk_type, 'impuesto', impuesto))
           FROM ${P}integros_product_impuestos_extra WHERE fk_product = p.rowid AND estado = 1) AS impuestos_json,
         (SELECT JSON_ARRAYAGG(fk_categorie) FROM ${P}categorie_product WHERE fk_product = p.rowid) AS categorias_json,
         (SELECT JSON_ARRAYAGG(JSON_OBJECT('price_level', price_level, 'price', price, 'price_ttc', price_ttc, 'tva_tx', tva_tx, 'rowid', rowid))
           FROM (
             SELECT price_level, price, price_ttc, tva_tx, rowid,
                    ROW_NUMBER() OVER (PARTITION BY price_level ORDER BY rowid DESC) AS rn
             FROM ${P}product_price
             WHERE fk_product = p.rowid AND price_level > 0 AND price > 0
           ) t WHERE rn = 1) AS precios_json,
         (SELECT JSON_OBJECT('fk_soc', pfp.fk_soc, 'nombre', s.nom)
           FROM ${P}product_fournisseur_price pfp
           LEFT JOIN ${P}societe s ON s.rowid = pfp.fk_soc
           WHERE pfp.fk_product = p.rowid ORDER BY pfp.rowid ASC LIMIT 1) AS proveedor_json,
         var.variantes_json
       FROM ${P}product p
       INNER JOIN ${P}product_extrafields pe ON pe.fk_object = p.rowid
       LEFT JOIN LATERAL (
         SELECT JSON_ARRAYAGG(JSON_OBJECT('atributo', va.atributo, 'valor', va.valor)) AS variantes_json
         FROM (
           SELECT pac.rowid,
                  GROUP_CONCAT(pa.label ORDER BY pa.position, pa.rowid SEPARATOR ' / ') AS atributo,
                  GROUP_CONCAT(pav.value ORDER BY pa.position, pa.rowid SEPARATOR ' / ') AS valor
           FROM ${P}product_attribute_combination pac
           LEFT JOIN ${P}product_attribute_combination2val c2v ON c2v.fk_prod_combination = pac.rowid
           LEFT JOIN ${P}product_attribute pa ON pa.rowid = c2v.fk_prod_attr
           LEFT JOIN ${P}product_attribute_value pav ON pav.rowid = c2v.fk_prod_attr_val
           WHERE pac.fk_product_parent = p.rowid
           GROUP BY pac.rowid
         ) va
       ) var ON TRUE
       WHERE p.rowid IN (${marcadores(ids.length)})
       ORDER BY p.rowid ASC`,
      ids,
    );
  }

  /** Productos regalo (promos tipo 3) por fk_pp, en el orden de la tabla. */
  async regalos(idsPp: number[]): Promise<Fila[]> {
    if (idsPp.length === 0) return [];
    return this.consultas.filas(
      `SELECT fk_pp, fk_product FROM ${P}integros_promociones_products_regalos
       WHERE fk_pp IN (${marcadores(idsPp.length)}) ORDER BY rowid`,
      idsPp,
    );
  }

  /**
   * Productos (por id) con sus relaciones, como los carga Eloquent en apipos
   * para los obsequios: barcodes, impuestos activos, precios por nivel (sin
   * deduplicar, del más reciente al más viejo), stock con nombre de almacén.
   */
  async productosConRelaciones(
    ids: number[],
    conCaracteristicas: boolean,
  ): Promise<ProductoConRelaciones[]> {
    if (ids.length === 0) return [];
    const m = marcadores(ids.length);
    const [productos, barcodes, impuestos, precios] = await Promise.all([
      this.consultas.filas(
        `SELECT p.rowid, p.ref, p.label, p.description, p.price, p.price_ttc, p.price_min, p.price_min_ttc,
                p.tva_tx, p.localtax1_tx, p.stock, p.fk_product_type,
                pe.rowid AS extra_rowid, pe.Descuento AS descuento, pe.venta_gramos, pe.venta_precio,
                pe.venta_cantidad, pe.descuento_global, pe.fk_plantilla_contable, pe.imagen_principal,
                ${conCaracteristicas ? 'pe.caracteristicas' : 'NULL'} AS caracteristicas,
                (SELECT JSON_ARRAYAGG(JSON_OBJECT('idAlmacen', ps.fk_entrepot, 'almacen', e.ref, 'cantidad', ps.reel))
                   FROM ${P}product_stock ps
                   LEFT JOIN ${P}entrepot e ON e.rowid = ps.fk_entrepot
                   WHERE ps.fk_product = p.rowid) AS stock_json,
                (SELECT ef.filename FROM ${P}ecm_files ef WHERE ef.src_object_type = 'product'
                   AND ef.src_object_id = p.rowid ORDER BY ef.rowid ASC LIMIT 1) AS imagen_archivo,
                (SELECT ef.filepath FROM ${P}ecm_files ef WHERE ef.src_object_type = 'product'
                   AND ef.src_object_id = p.rowid ORDER BY ef.rowid ASC LIMIT 1) AS imagen_ruta
         FROM ${P}product p
         LEFT JOIN ${P}product_extrafields pe ON pe.fk_object = p.rowid
         WHERE p.rowid IN (${m}) ORDER BY p.rowid`,
        ids,
      ),
      this.consultas.filas(
        `SELECT fk_product, barcode FROM ${P}product_barcode WHERE fk_product IN (${m}) ORDER BY rowid`,
        ids,
      ),
      this.consultas.filas(
        `SELECT fk_product, fk_type, impuesto FROM ${P}integros_product_impuestos_extra
         WHERE estado = 1 AND fk_product IN (${m}) ORDER BY rowid`,
        ids,
      ),
      this.consultas.filas(
        `SELECT fk_product, price_level, price, price_ttc, tva_tx FROM ${P}product_price
         WHERE price_level > 0 AND price > 0 AND fk_product IN (${m}) ORDER BY rowid DESC`,
        ids,
      ),
    ]);
    return productos.map((p): ProductoConRelaciones => ({
      ...p,
      barcodes: barcodes.filter((b) => b.fk_product === p.rowid).map((b) => b.barcode),
      impuestosExtra: impuestos.filter((i) => i.fk_product === p.rowid),
      precios: precios.filter((r) => r.fk_product === p.rowid),
    }));
  }

  /** Packs de esos productos por unidades. */
  async packs(ids: number[]): Promise<Fila[]> {
    if (ids.length === 0) return [];
    return this.consultas.filas(
      `SELECT fk_product, unidades, precio, precio_minimo FROM ${P}product_packs
       WHERE fk_product IN (${marcadores(ids.length)}) ORDER BY unidades, rowid`,
      ids,
    );
  }

  /** Lotes con existencia de esos productos en la bodega. */
  async lotes(ids: number[], idAlmacen: number): Promise<Fila[]> {
    if (ids.length === 0) return [];
    return this.consultas.filas(
      `SELECT ps.fk_product, pb.batch, pb.qty FROM ${P}product_batch pb
       INNER JOIN ${P}product_stock ps ON ps.rowid = pb.fk_product_stock
       WHERE ps.fk_product IN (${marcadores(ids.length)}) AND ps.fk_entrepot = ? AND pb.qty > 0
       ORDER BY pb.rowid`,
      [...ids, idAlmacen],
    );
  }

  /** Existencia (reel) del producto en la bodega, o null. */
  async stockEnAlmacen(idProducto: number, idAlmacen: number): Promise<unknown> {
    const [fila] = await this.consultas.filas(
      `SELECT reel FROM ${P}product_stock WHERE fk_product = ? AND fk_entrepot = ? LIMIT 1`,
      [idProducto, idAlmacen],
    );
    return fila?.reel ?? null;
  }

  /** Bodega de la terminal del usuario (pos_cash.fk_soc = usuario, la primera). */
  async almacenDeUsuario(idUsuario: number): Promise<number> {
    const [fila] = await this.consultas.filas(
      `SELECT fk_warehouse FROM ${P}pos_cash WHERE fk_soc = ? ORDER BY rowid LIMIT 1`,
      [idUsuario],
    );
    return Number(fila?.fk_warehouse ?? 0) || 0;
  }

  async unidadesMedida(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT unit_type, scale, short_label FROM ${P}c_units ORDER BY rowid`,
    );
  }

  /**
   * Cuentas de venta (tipo_doc 2) de un grupo de retención (11 Retefuente,
   * 10 ReteIVA) de cada plantilla, de la más nueva a la más vieja.
   */
  async cuentasRetencion(idsPlantilla: number[], grupo: number): Promise<Fila[]> {
    if (idsPlantilla.length === 0) return [];
    return this.consultas.filas(
      `SELECT pcc.fk_plantilla, pcc.tipo_contribuyente, cc.codigo, cc.porcentaje, cc.base
       FROM ${P}integros_plantillas_contables_cuentas pcc
       INNER JOIN ${P}cuentas_contables cc ON cc.codigo = pcc.cuenta
       WHERE COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) = ?
         AND pcc.tipo_doc = 2 AND pcc.fk_plantilla IN (${marcadores(idsPlantilla.length)})
       ORDER BY pcc.rowid DESC`,
      [grupo, ...idsPlantilla],
    );
  }

  /**
   * Primer producto (distinto del excluido) que ya usa la ref o el código:
   * códigos adicionales, product.barcode/ref, codigo_barras viejo y Ref de packs.
   */
  async duenoDeRef(ref: string, excluir: number): Promise<Fila | null> {
    const [fila] = await this.consultas.filas(
      `SELECT p.ref, p.label FROM ${P}product p WHERE p.ref = ?${excluir > 0 ? ' AND p.rowid <> ?' : ''} LIMIT 1`,
      excluir > 0 ? [ref, excluir] : [ref],
    );
    return fila ?? null;
  }

  async duenoDeCodigo(codigo: string, excluir: number): Promise<Fila | null> {
    const ex = excluir > 0 ? ' AND p.rowid <> ?' : '';
    const v = (x: unknown[]) => (excluir > 0 ? [...x, excluir] : x);
    const [fila] = await this.consultas.filas(
      `SELECT p.ref, p.label FROM ${P}product_barcode pb INNER JOIN ${P}product p ON p.rowid = pb.fk_product WHERE pb.barcode = ?${ex}
       UNION SELECT p.ref, p.label FROM ${P}product p WHERE (p.barcode = ? OR p.ref = ?)${ex}
       UNION SELECT p.ref, p.label FROM ${P}product_extrafields pe INNER JOIN ${P}product p ON p.rowid = pe.fk_object WHERE pe.codigo_barras = ?${ex}
       UNION SELECT p.ref, CONCAT(p.label, ' - pack de ', pp.unidades, ' unidades') FROM ${P}product_packs pp INNER JOIN ${P}product p ON p.rowid = pp.fk_product WHERE pp.ref = ?${ex}
       LIMIT 1`,
      [...v([codigo]), ...v([codigo, codigo]), ...v([codigo]), ...v([codigo])],
    );
    return fila ?? null;
  }
}
