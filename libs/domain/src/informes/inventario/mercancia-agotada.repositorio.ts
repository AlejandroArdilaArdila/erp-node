import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  condicionProductosInventario,
  type OpcionesInventario,
  siNo,
} from './filtros-inventario.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Columnas de la grilla, sobre las filas ya agrupadas `x` (producto × proveedor × almacén). */
export const CAMPOS_MERCANCIA_AGOTADA = {
  ref: { sql: 'x.ref', tipo: 'texto' },
  nombre: { sql: 'x.label', tipo: 'texto' },
  stock: { sql: 'x.stock', tipo: 'numero' },
  almacen: { sql: 'x.almacen', tipo: 'texto' },
  proveedor: { sql: 'x.proveedor', tipo: 'texto' },
  refProveedor: { sql: 'x.ref_proveedor', tipo: 'texto' },
  ultimaCompra: { sql: 'x.ultima_fecha', tipo: 'fecha' },
  ultimaFactura: { sql: 'x.ultima_factura', tipo: 'texto' },
  enVenta: { sql: 'x.en_venta', tipo: 'lista', valores: ['Sí', 'No'] },
  enCompra: { sql: 'x.en_compra', tipo: 'lista', valores: ['Sí', 'No'] },
} satisfies Record<string, CampoGrilla>;
export type CampoMercanciaAgotada = keyof typeof CAMPOS_MERCANCIA_AGOTADA;

export interface MercanciaAgotadaFila {
  idProducto: number;
  ref: string;
  nombre: string | null;
  servicio: boolean;
  /** Stock del almacén (0 si el producto no tiene stock en ninguno). */
  stock: string;
  idAlmacen: number | null;
  almacen: string | null;
  proveedor: string | null;
  refProveedor: string | null;
  /** Fecha y ref. de la última factura de compra del producto. */
  ultimaCompra: string | null;
  ultimaFactura: string | null;
  enVenta: 'Sí' | 'No';
  enCompra: 'Sí' | 'No';
}

/**
 * Informe "Mercancía agotada" (solo lectura): productos sin stock o con stock en el mínimo de alerta
 * o por debajo, por almacén y proveedor, con su última compra. Igual que custom/informes
 * MercanciaAgotadaApi::listMercanciaVenta.
 *
 * Corrige el original, que con ONLY_FULL_GROUP_BY (el sql_mode del servidor) fallaba siempre y
 * devolvía la grilla vacía: agrupaba por producto, proveedor y almacén pero seleccionaba sin
 * agregar el stock, la ref. del proveedor y la última compra. Aquí se toman con MAX (son un
 * solo valor por grupo, salvo si un proveedor tiene varias referencias para el producto). Además:
 * `entity = 1` fijo → la entidad del usuario.
 */
@Injectable()
export class MercanciaAgotadaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoMercanciaAgotada>,
    entity: number,
    o: OpcionesInventario,
  ): Promise<{ filas: MercanciaAgotadaFila[]; total: number }> {
    const agrupada = sql`SELECT p.rowid, p.ref, p.label, p.fk_product_type,
          s.rowid AS id_proveedor, e.rowid AS id_almacen,
          CAST(COALESCE(MAX(ps.reel), 0) AS DECIMAL(24,4)) AS stock,
          MAX(e.ref) AS almacen, MAX(s.nom) AS proveedor, MAX(pf.ref_fourn) AS ref_proveedor,
          MAX(ult.ultima_fecha) AS ultima_fecha, MAX(ult.ref) AS ultima_factura,
          ${sql.raw(siNo('p.tosell'))} AS en_venta, ${sql.raw(siNo('p.tobuy'))} AS en_compra
        FROM ${t('product')} p
        LEFT JOIN ${t('product_stock')} ps ON ps.fk_product = p.rowid
        LEFT JOIN ${t('entrepot')} e ON e.rowid = ps.fk_entrepot
        LEFT JOIN ${t('product_fournisseur_price')} pf ON pf.fk_product = p.rowid
        LEFT JOIN ${t('societe')} s ON s.rowid = pf.fk_soc
        LEFT JOIN (
          SELECT ffd.fk_product, MAX(ff.datef) AS ultima_fecha,
                 SUBSTRING_INDEX(GROUP_CONCAT(ff.ref ORDER BY ff.datef DESC), ',', 1) AS ref
          FROM ${t('facture_fourn')} ff
          INNER JOIN ${t('facture_fourn_det')} ffd ON ffd.fk_facture_fourn = ff.rowid
          WHERE ff.fk_statut > 0
          GROUP BY ffd.fk_product
        ) AS ult ON ult.fk_product = p.rowid
        WHERE (ps.reel IS NULL OR ps.reel <= p.seuil_stock_alerte)
          AND p.entity = ${entity}
          ${condicionProductosInventario(o)}
        GROUP BY p.rowid, s.rowid, e.rowid`;
    const pagina = await this.filas(
      sql`SELECT x.*, DATE_FORMAT(x.ultima_fecha, '%Y-%m-%d') AS ultima_compra, COUNT(*) OVER () AS cnt
          FROM (${agrupada}) x
          WHERE ${condicionesGrilla(CAMPOS_MERCANCIA_AGOTADA, c.filtros)}
          ORDER BY ${ordenGrilla(CAMPOS_MERCANCIA_AGOTADA, c.orden, sql`x.label ASC, x.rowid ASC, x.id_proveedor ASC, x.id_almacen ASC`, 'x.rowid ASC, x.id_proveedor ASC, x.id_almacen ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const total = pagina[0]
      ? n(pagina[0].cnt)
      : n(
          (
            await this.filas(
              sql`SELECT COUNT(*) AS cnt FROM (${agrupada}) x
                  WHERE ${condicionesGrilla(CAMPOS_MERCANCIA_AGOTADA, c.filtros)}`,
            )
          )[0]?.cnt,
        );
    return {
      total,
      filas: pagina.map((f) => ({
        idProducto: n(f.rowid),
        ref: texto(f.ref) ?? '',
        nombre: texto(f.label),
        servicio: n(f.fk_product_type) === 1,
        stock: texto(f.stock) ?? '0.0000',
        idAlmacen: f.id_almacen === null ? null : n(f.id_almacen),
        almacen: texto(f.almacen),
        proveedor: texto(f.proveedor),
        refProveedor: texto(f.ref_proveedor),
        ultimaCompra: texto(f.ultima_compra),
        ultimaFactura: texto(f.ultima_factura),
        enVenta: texto(f.en_venta) === 'Sí' ? 'Sí' : 'No',
        enCompra: texto(f.en_compra) === 'Sí' ? 'Sí' : 'No',
      })),
    };
  }
}
