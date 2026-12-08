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
import { siNo } from './filtros-inventario.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Precio de compra vigente en la fecha del movimiento o, si no hay, el costo de la ficha. */
const PRECIO = 'COALESCE(pfp.unitprice, p.cost_price)';
/** Salidas (tipos 1 y 3) en negativo. */
const SIGNO = 'CASE WHEN m.type_mouvement IN (1, 3) THEN -1 ELSE 1 END';
const CANTIDAD = `(${SIGNO} * ABS(m.value))`;
const COSTO_TOTAL = `ROUND(${PRECIO} * ${CANTIDAD}, 2)`;
const CON_IVA = `ROUND(${PRECIO} * ${CANTIDAD} * (1 + p.tva_tx / 100), 2)`;
const TIPO = `(CASE m.type_mouvement WHEN 0 THEN 'E' WHEN 1 THEN 'S' WHEN 2 THEN 'E' WHEN 3 THEN 'S'
  ELSE CAST(m.type_mouvement AS CHAR) END)`;

/** Columnas de la grilla: expresiones sobre el movimiento `m`, el producto `p` y el precio `pfp`. */
export const CAMPOS_AJUSTES_SALIDA = {
  refProducto: { sql: 'p.ref', tipo: 'texto' },
  producto: { sql: 'p.label', tipo: 'texto' },
  cantidadOriginal: { sql: 'm.value', tipo: 'numero' },
  cantidad: { sql: CANTIDAD, tipo: 'numero' },
  costoUnitario: { sql: `(${SIGNO} * ${PRECIO})`, tipo: 'numero' },
  costoTotal: { sql: COSTO_TOTAL, tipo: 'numero' },
  valorConIva: { sql: CON_IVA, tipo: 'numero' },
  fecha: { sql: 'm.datem', tipo: 'fecha' },
  fechaPrecio: { sql: 'pfp.tms', tipo: 'fecha' },
  codigoInventario: { sql: 'm.inventorycode', tipo: 'texto' },
  etiqueta: { sql: 'm.label', tipo: 'texto' },
  lote: { sql: 'm.batch', tipo: 'texto' },
  tipo: { sql: TIPO, tipo: 'texto' },
  tasaIva: { sql: 'p.tva_tx', tipo: 'numero' },
  costoFicha: { sql: 'p.cost_price', tipo: 'numero' },
  idMovimiento: { sql: 'm.rowid', tipo: 'numero' },
  idUsuario: { sql: 'm.fk_user_author', tipo: 'numero' },
  unidadMedida: { sql: "CONCAT(pe.unidad_medida, ' ', pe.unidad_peso)", tipo: 'texto' },
  unidadEmbalaje: { sql: 'pe.unidad_embalaje', tipo: 'texto' },
  enVenta: { sql: siNo('p.tosell'), tipo: 'lista', valores: ['Sí', 'No'] },
  enCompra: { sql: siNo('p.tobuy'), tipo: 'lista', valores: ['Sí', 'No'] },
} satisfies Record<string, CampoGrilla>;
export type CampoAjustesSalida = keyof typeof CAMPOS_AJUSTES_SALIDA;

export interface ParametrosAjustesSalida {
  /** 'Y-m-d', ambos incluidos. */
  fechaDesde: string;
  fechaHasta: string;
  /** Usuarios que hicieron el movimiento. */
  usuarios: number[];
}

export interface AjusteSalidaFila {
  idMovimiento: number;
  idProducto: number;
  refProducto: string | null;
  producto: string | null;
  /** 'Y-m-d H:i:s'. */
  fecha: string | null;
  /** E (entrada) o S (salida); otro tipo, su número. */
  tipo: string;
  /** Cantidad del movimiento tal como quedó y con signo (salidas en negativo). */
  cantidadOriginal: string;
  cantidad: string;
  /** Precio de compra vigente en la fecha (o costo de la ficha), con el signo del movimiento. */
  costoUnitario: string | null;
  costoTotal: string | null;
  valorConIva: string | null;
  /** Fecha del precio de proveedor usado; null si se usó el costo de la ficha. */
  fechaPrecio: string | null;
  tasaIva: string | null;
  costoFicha: string | null;
  etiqueta: string | null;
  codigoInventario: string | null;
  lote: string | null;
  idUsuario: number | null;
  unidadMedida: string | null;
  unidadEmbalaje: string | null;
  enVenta: 'Sí' | 'No';
  enCompra: 'Sí' | 'No';
}

export interface TotalesAjustesSalida {
  cantidad: string;
  costo: string;
  valorConIva: string;
}

/**
 * Informe "Ajustes de salida" (solo lectura): movimientos de stock manuales (sin documento de
 * origen) de productos, con su costo a precio de compra vigente en la fecha. Igual que
 * custom/informes AjustesSalidaApi::listAjusteSalida.
 *
 * Corrige el original: las fechas iban pegadas al SQL sin escapar (inyección) y el rango terminaba
 * en 'hasta 23:59:59' (dejaba fuera fracciones de segundo); aquí, el día completo. No devuelve
 * fk_origin ni origintype: el informe solo trae movimientos sin origen, siempre vacíos.
 */
@Injectable()
export class AjustesSalidaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoAjustesSalida>,
    p: ParametrosAjustesSalida,
  ): Promise<{ filas: AjusteSalidaFila[]; total: number; totales: TotalesAjustesSalida }> {
    const desde = sql`FROM ${t('stock_mouvement')} AS m
      INNER JOIN ${t('product')} AS p ON m.fk_product = p.rowid
      INNER JOIN ${t('product_extrafields')} pe ON pe.fk_object = p.rowid
      LEFT JOIN LATERAL (
        SELECT pfp2.unitprice, pfp2.tms FROM ${t('product_fournisseur_price')} pfp2
        WHERE pfp2.fk_product = p.rowid AND pfp2.status = 1 AND pfp2.tms <= m.datem
        ORDER BY pfp2.tms DESC LIMIT 1
      ) pfp ON TRUE
      WHERE p.fk_product_type = 0
        AND (m.origintype IS NULL OR m.origintype = '')
        AND (m.fk_origin IS NULL OR m.fk_origin = 0)
        AND m.datem >= CAST(${p.fechaDesde} AS DATE)
        AND m.datem < DATE_ADD(CAST(${p.fechaHasta} AS DATE), INTERVAL 1 DAY)
        ${
          p.usuarios.length
            ? sql`AND m.fk_user_author IN (${sql.join(
                p.usuarios.map((u) => sql`${u}`),
                sql`, `,
              )})`
            : sql``
        }
        AND NOT EXISTS (SELECT 1 FROM ${t('informes_productos_servicios_excluidos')} pex WHERE pex.fk_product = p.rowid)
        AND ${condicionesGrilla(CAMPOS_AJUSTES_SALIDA, c.filtros)}`;
    const [pagina, resumen] = await Promise.all([
      this.filas(
        sql`SELECT m.rowid AS mid, p.rowid, p.ref, p.label, DATE_FORMAT(m.datem, '%Y-%m-%d %H:%i:%s') AS fecha,
              ${sql.raw(TIPO)} AS tipo,
              CAST(m.value AS DECIMAL(24,4)) AS qty_original, CAST(${sql.raw(CANTIDAD)} AS DECIMAL(24,4)) AS qty,
              CAST(${sql.raw(SIGNO)} * ${sql.raw(PRECIO)} AS DECIMAL(24,4)) AS costo_unitario,
              CAST(${sql.raw(COSTO_TOTAL)} AS DECIMAL(24,2)) AS costo_total,
              CAST(${sql.raw(CON_IVA)} AS DECIMAL(24,2)) AS vlr_imp,
              DATE_FORMAT(pfp.tms, '%Y-%m-%d %H:%i:%s') AS fecha_precio,
              CAST(p.tva_tx AS DECIMAL(7,3)) AS tva_tx, CAST(p.cost_price AS DECIMAL(24,4)) AS cost_price,
              m.label AS etiqueta, m.inventorycode, m.batch, m.fk_user_author,
              CONCAT(pe.unidad_medida, ' ', pe.unidad_peso) AS unidad_medida, pe.unidad_embalaje,
              ${sql.raw(siNo('p.tosell'))} AS en_venta, ${sql.raw(siNo('p.tobuy'))} AS en_compra
            ${desde}
            ORDER BY ${ordenGrilla(CAMPOS_AJUSTES_SALIDA, c.orden, sql`m.datem DESC, m.rowid DESC`, 'm.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
      this.filas(
        sql`SELECT COUNT(*) AS cnt,
              CAST(ROUND(SUM(${sql.raw(CANTIDAD)}), 2) AS DECIMAL(24,2)) AS total_qty,
              CAST(ROUND(SUM(${sql.raw(PRECIO)} * ${sql.raw(CANTIDAD)}), 2) AS DECIMAL(24,2)) AS total_costo,
              CAST(ROUND(SUM(${sql.raw(PRECIO)} * ${sql.raw(CANTIDAD)} * (1 + p.tva_tx / 100)), 2) AS DECIMAL(24,2)) AS total_iva
            ${desde}`,
      ),
    ]);
    const r = resumen[0] ?? {};
    return {
      total: n(r.cnt),
      totales: {
        cantidad: texto(r.total_qty) ?? '0.00',
        costo: texto(r.total_costo) ?? '0.00',
        valorConIva: texto(r.total_iva) ?? '0.00',
      },
      filas: pagina.map((f) => ({
        idMovimiento: n(f.mid),
        idProducto: n(f.rowid),
        refProducto: texto(f.ref),
        producto: texto(f.label),
        fecha: texto(f.fecha),
        tipo: texto(f.tipo) ?? '',
        cantidadOriginal: texto(f.qty_original) ?? '0',
        cantidad: texto(f.qty) ?? '0',
        costoUnitario: texto(f.costo_unitario),
        costoTotal: texto(f.costo_total),
        valorConIva: texto(f.vlr_imp),
        fechaPrecio: texto(f.fecha_precio),
        tasaIva: texto(f.tva_tx),
        costoFicha: texto(f.cost_price),
        etiqueta: texto(f.etiqueta),
        codigoInventario: texto(f.inventorycode),
        lote: texto(f.batch),
        idUsuario: f.fk_user_author === null ? null : n(f.fk_user_author),
        unidadMedida: texto(f.unidad_medida),
        unidadEmbalaje: texto(f.unidad_embalaje),
        enVenta: texto(f.en_venta) === 'Sí' ? 'Sí' : 'No',
        enCompra: texto(f.en_compra) === 'Sí' ? 'Sí' : 'No',
      })),
    };
  }
}
