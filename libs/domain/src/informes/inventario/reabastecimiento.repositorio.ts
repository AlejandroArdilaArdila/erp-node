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

/** Columnas de la grilla, sobre una fila por producto `x`. */
export const CAMPOS_REABASTECIMIENTO = {
  ref: { sql: 'x.ref', tipo: 'texto' },
  nombre: { sql: 'x.label', tipo: 'texto' },
  promedioCantidad: { sql: 'x.promedio_qty', tipo: 'numero' },
  promedioDias: { sql: 'x.promedio_dias', tipo: 'numero' },
  ultimaCompra: { sql: 'x.ultima_compra', tipo: 'fecha' },
  stock: { sql: 'x.stock', tipo: 'numero' },
  enVenta: { sql: 'x.en_venta', tipo: 'lista', valores: ['Sí', 'No'] },
  enCompra: { sql: 'x.en_compra', tipo: 'lista', valores: ['Sí', 'No'] },
} satisfies Record<string, CampoGrilla>;
export type CampoReabastecimiento = keyof typeof CAMPOS_REABASTECIMIENTO;

export interface ReabastecimientoFila {
  idProducto: number;
  ref: string;
  nombre: string | null;
  /** Cantidad promedio por línea de compra; null sin compras. */
  promedioCantidad: string | null;
  /** Días promedio entre fechas de compra distintas; null con menos de dos fechas. */
  promedioDias: string | null;
  /** Fecha de la última factura de compra, 'Y-m-d'. */
  ultimaCompra: string | null;
  /** Stock total (todos los almacenes); null si nunca tuvo stock. */
  stock: string | null;
  enVenta: 'Sí' | 'No';
  enCompra: 'Sí' | 'No';
}

/**
 * Informe "Reabastecimiento" (solo lectura): por producto, cantidad promedio de compra, días
 * promedio entre compras ((última − primera) ÷ (fechas distintas − 1)), última compra y stock
 * total. Igual que custom/informes ReabastecimientoApi::listReabastecimiento (que tampoco filtra el
 * estado de las facturas de compra).
 *
 * Diferencia: el original no filtraba la entidad del producto; aquí, la del usuario.
 */
@Injectable()
export class ReabastecimientoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoReabastecimiento>,
    entity: number,
    o: OpcionesInventario,
  ): Promise<{ filas: ReabastecimientoFila[]; total: number }> {
    const porProducto = sql`SELECT p.rowid, p.ref, p.label,
          CAST(pc.promedio_qty AS DECIMAL(24,4)) AS promedio_qty,
          CAST(cp.promedio_dias AS DECIMAL(24,4)) AS promedio_dias,
          cp.ultima_compra,
          CAST(st.stock AS DECIMAL(24,4)) AS stock,
          ${sql.raw(siNo('p.tosell'))} AS en_venta, ${sql.raw(siNo('p.tobuy'))} AS en_compra
        FROM ${t('product')} p
        LEFT JOIN (
          SELECT fk_product, SUM(reel) AS stock FROM ${t('product_stock')} GROUP BY fk_product
        ) AS st ON st.fk_product = p.rowid
        LEFT JOIN (
          SELECT fk_product, AVG(qty) AS promedio_qty FROM ${t('facture_fourn_det')} GROUP BY fk_product
        ) AS pc ON pc.fk_product = p.rowid
        LEFT JOIN (
          SELECT fd.fk_product, MAX(f.datef) AS ultima_compra,
                 DATEDIFF(MAX(f.datef), MIN(f.datef)) / NULLIF(COUNT(DISTINCT f.datef) - 1, 0) AS promedio_dias
          FROM ${t('facture_fourn_det')} fd
          JOIN ${t('facture_fourn')} f ON f.rowid = fd.fk_facture_fourn
          GROUP BY fd.fk_product
        ) AS cp ON cp.fk_product = p.rowid
        WHERE p.entity = ${entity}
          ${condicionProductosInventario(o)}`;
    const where = condicionesGrilla(CAMPOS_REABASTECIMIENTO, c.filtros);
    const pagina = await this.filas(
      sql`SELECT x.*, DATE_FORMAT(x.ultima_compra, '%Y-%m-%d') AS ultima, COUNT(*) OVER () AS cnt
          FROM (${porProducto}) x WHERE ${where}
          ORDER BY ${ordenGrilla(CAMPOS_REABASTECIMIENTO, c.orden, sql`x.ref ASC, x.rowid ASC`, 'x.rowid ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const total = pagina[0]
      ? n(pagina[0].cnt)
      : n(
          (await this.filas(sql`SELECT COUNT(*) AS cnt FROM (${porProducto}) x WHERE ${where}`))[0]
            ?.cnt,
        );
    return {
      total,
      filas: pagina.map((f) => ({
        idProducto: n(f.rowid),
        ref: texto(f.ref) ?? '',
        nombre: texto(f.label),
        promedioCantidad: texto(f.promedio_qty),
        promedioDias: texto(f.promedio_dias),
        ultimaCompra: texto(f.ultima),
        stock: texto(f.stock),
        enVenta: texto(f.en_venta) === 'Sí' ? 'Sí' : 'No',
        enCompra: texto(f.en_compra) === 'Sí' ? 'Sí' : 'No',
      })),
    };
  }
}
