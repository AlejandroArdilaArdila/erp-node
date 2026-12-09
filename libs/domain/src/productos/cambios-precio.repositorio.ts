import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
  sqlCodigosBarras,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/**
 * Precio de proveedor de un producto (el de `pos`: 1 el último registrado, 2 el anterior), con su
 * descuento: el CTE RankedPrices de integros como subconsulta de la fila.
 */
const compra = (campo: string, pos: 1 | 2) =>
  `(SELECT ${campo} FROM ${P}product_fournisseur_price pfp
     WHERE pfp.fk_product = ipp.id_producto
     ORDER BY pfp.datec DESC, pfp.rowid DESC LIMIT 1${pos === 2 ? ' OFFSET 1' : ''})`;
const UNITARIO = 'pfp.unitprice * (1 - COALESCE(pfp.remise_percent, 0) / 100)';
const COMPRA_NUEVA = `COALESCE(${compra(UNITARIO, 1)}, p.cost_price, 0)`;
const COMPRA_ANTERIOR = compra(UNITARIO, 2);
const PROVEEDOR = `(SELECT s.nom FROM ${P}societe s WHERE s.rowid = ${compra('pfp.fk_soc', 1)})`;
/** En un cambio manual, el precio que había antes; en una propuesta de compra, el vigente. */
const VENTA_ANTERIOR =
  '(CASE WHEN ipp.fk_facture_fourn IS NULL AND ipp.precio_anterior > 0 THEN ipp.precio_anterior ELSE p.price_ttc END)';
const ORIGEN = `(CASE WHEN ipp.fk_facture_fourn IS NOT NULL
    THEN CONCAT('Factura ', COALESCE(ff.ref, ipp.fk_facture_fourn)) ELSE 'Cambio manual' END)`;
/** Quién: el que validó la factura o el autor del precio que dejó ese cambio manual. */
const USUARIO = `(CASE WHEN ipp.fk_facture_fourn IS NOT NULL
    THEN (SELECT uo.login FROM ${P}user uo WHERE uo.rowid = COALESCE(ff.fk_user_valid, ff.fk_user_author))
    ELSE (SELECT uo.login FROM ${P}product_price ppo JOIN ${P}user uo ON uo.rowid = ppo.fk_user_author
           WHERE ppo.fk_product = ipp.id_producto AND ppo.price_level = GREATEST(ipp.price_level, 1)
             AND ABS(ppo.price_ttc - ipp.precio_venta) < 1 AND ppo.date_price <= ipp.tms + INTERVAL 5 SECOND
           ORDER BY ppo.date_price DESC, ppo.rowid DESC LIMIT 1) END)`;

/**
 * Columnas de la lista de cambios de precio (getPriceConfigList del módulo Precios de integros).
 * Corrige integros: el mínimo se ve y se filtra (integros lo traía pero no lo mostraba) y la
 * diferencia venta − compra usa la misma compra que se muestra (integros la restaba sin el costo
 * del producto cuando no había precio de proveedor).
 */
export const CAMPOS_CAMBIO_PRECIO = {
  id: { sql: 'ipp.rowid', tipo: 'numero' },
  ref: { sql: 'p.ref', tipo: 'texto' },
  producto: { sql: 'p.label', tipo: 'texto' },
  codigoBarras: { sql: sqlCodigosBarras('p'), tipo: 'texto', ordenable: false },
  origen: { sql: ORIGEN, tipo: 'texto' },
  idFacturaCompra: { sql: 'COALESCE(ipp.fk_facture_fourn, 0)', tipo: 'numero' },
  usuario: { sql: `COALESCE(${USUARIO}, '')`, tipo: 'texto' },
  proveedor: { sql: `COALESCE(${PROVEEDOR}, '')`, tipo: 'texto' },
  compraAnterior: { sql: COMPRA_ANTERIOR, tipo: 'numero' },
  compraNueva: { sql: COMPRA_NUEVA, tipo: 'numero' },
  ventaAnterior: { sql: VENTA_ANTERIOR, tipo: 'numero' },
  ventaNueva: { sql: 'ipp.precio_venta', tipo: 'numero' },
  minimo: { sql: 'ipp.precio_minimo', tipo: 'numero' },
  diferencia: { sql: `(COALESCE(ipp.precio_venta, 0) - ${COMPRA_NUEVA})`, tipo: 'numero' },
  margen: { sql: 'ipp.margen', tipo: 'numero' },
  fecha: { sql: 'DATE(ipp.tms)', tipo: 'fecha' },
  etiquetado: {
    sql: "(CASE WHEN ipp.etiquetado = 'Etiquetado' THEN '1' ELSE '0' END)",
    tipo: 'lista',
    valores: ['0', '1'],
  },
} satisfies Record<string, CampoGrilla>;
export type CampoCambioPrecio = keyof typeof CAMPOS_CAMBIO_PRECIO;

export interface CambioPrecioFila {
  id: number;
  idProducto: number;
  ref: string | null;
  producto: string | null;
  /** Códigos de barras del producto, separados por ", ". */
  codigoBarras: string | null;
  origen: string;
  idFacturaCompra: number | null;
  usuario: string | null;
  proveedor: string | null;
  compraAnterior: string | null;
  compraNueva: string;
  ventaAnterior: string | null;
  ventaNueva: string;
  minimo: string | null;
  /** Mínimo vigente del producto (con IVA). */
  minimoActual: string | null;
  diferencia: string;
  margen: string | null;
  iva: string;
  fecha: string | null;
  etiquetado: boolean;
  /** 1 por confirmar (o ya aplicado si es un cambio manual), 2 en edición en integros. */
  estado: number;
}

const DESDE = sql.raw(`${P}integros_productos_precios ipp
  JOIN ${P}product p ON p.rowid = ipp.id_producto
  LEFT JOIN ${P}facture_fourn ff ON ff.rowid = ipp.fk_facture_fourn`);

const D = (expr: string, escala = 4) => `CAST(${expr} AS DECIMAL(24,${escala}))`;
const COLUMNAS = sql.raw(`ipp.rowid, ipp.id_producto, p.ref, p.label,
  ${sqlCodigosBarras('p')} AS codigos, ${ORIGEN} AS origen,
  ipp.fk_facture_fourn, ${USUARIO} AS usuario, ${PROVEEDOR} AS proveedor,
  ${D(COMPRA_ANTERIOR)} AS compra_anterior, ${D(COMPRA_NUEVA)} AS compra_nueva,
  ${D(VENTA_ANTERIOR, 2)} AS venta_anterior, ${D('ipp.precio_venta', 2)} AS venta_nueva,
  ${D('ipp.precio_minimo', 2)} AS minimo, ${D('p.price_min_ttc', 2)} AS minimo_actual,
  ${D(`COALESCE(ipp.precio_venta, 0) - ${COMPRA_NUEVA}`)} AS diferencia,
  ${D('ipp.margen', 2)} AS margen, ${D('p.tva_tx', 3)} AS iva,
  DATE_FORMAT(ipp.tms, '%Y-%m-%d %H:%i:%s') AS fecha, ipp.etiquetado, ipp.estado`);

function aFila(f: Fila): CambioPrecioFila {
  return {
    id: n(f.rowid),
    idProducto: n(f.id_producto),
    ref: texto(f.ref),
    producto: texto(f.label),
    codigoBarras: texto(f.codigos),
    origen: texto(f.origen) ?? '',
    idFacturaCompra: f.fk_facture_fourn === null ? null : n(f.fk_facture_fourn),
    usuario: texto(f.usuario),
    proveedor: texto(f.proveedor),
    compraAnterior: texto(f.compra_anterior),
    compraNueva: texto(f.compra_nueva) ?? '0',
    ventaAnterior: texto(f.venta_anterior),
    ventaNueva: texto(f.venta_nueva) ?? '0',
    minimo: texto(f.minimo),
    minimoActual: texto(f.minimo_actual),
    diferencia: texto(f.diferencia) ?? '0',
    margen: texto(f.margen),
    iva: texto(f.iva) ?? '0',
    fecha: texto(f.fecha),
    etiquetado: f.etiquetado === 'Etiquetado',
    estado: n(f.estado),
  };
}

/** Lo que se necesita de una fila para confirmarla, descartarla o marcar su etiquetado. */
export interface CambioPrecioParaEditar {
  id: number;
  idProducto: number;
  estado: number;
  precioVenta: string;
  precioMinimo: string | null;
  impuestosExtra: boolean;
  nivel: number;
}

/**
 * Lista de cambios de precio de integros (`llx_integros_productos_precios`): las propuestas que deja
 * la validación de una compra cuando varió el costo y el historial de los cambios manuales, para
 * confirmarlos, descartarlos y llevar el etiquetado. Las filas confirmadas (3) o descartadas (4) no
 * se listan.
 */
@Injectable()
export class CambiosPrecioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(e: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await e.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoCambioPrecio>,
    entity: number,
  ): Promise<{ filas: CambioPrecioFila[]; total: number }> {
    const where = sql`ipp.estado NOT IN (3, 4) AND ipp.entity = ${entity}
      AND ${condicionesGrilla(CAMPOS_CAMBIO_PRECIO, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_CAMBIO_PRECIO, c.orden, sql`ipp.tms DESC, ipp.rowid DESC`, 'ipp.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  /** Bloquea la fila (FOR UPDATE) para cambiarla dentro de la transacción. */
  async paraEditar(
    tx: LegacyEjecutor,
    id: number,
    entity: number,
  ): Promise<CambioPrecioParaEditar | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid, id_producto, estado, ${sql.raw(D('precio_venta', 2))} AS precio_venta,
                 ${sql.raw(D('precio_minimo', 2))} AS precio_minimo, impuestos_extra, price_level
            FROM ${t('integros_productos_precios')}
           WHERE rowid = ${id} AND entity = ${entity} FOR UPDATE`,
    );
    if (!f) return null;
    const extra = texto(f.impuestos_extra)?.trim() ?? '';
    return {
      id: n(f.rowid),
      idProducto: n(f.id_producto),
      estado: n(f.estado),
      precioVenta: texto(f.precio_venta) ?? '0',
      precioMinimo: texto(f.precio_minimo),
      impuestosExtra: extra !== '' && extra !== '[]' && extra !== 'null',
      nivel: n(f.price_level),
    };
  }

  /** Confirmada (3): con el precio y el mínimo que quedaron en el producto. */
  async confirmar(
    tx: LegacyEjecutor,
    id: number,
    precioVenta: string,
    precioMinimo: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_productos_precios')}
             SET estado = 3, precio_venta = ${precioVenta}, precio_minimo = ${precioMinimo}
           WHERE rowid = ${id}`,
    );
  }

  async descartar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_productos_precios')} SET estado = 4 WHERE rowid = ${id}`,
    );
  }

  async etiquetado(tx: LegacyEjecutor, id: number, etiquetado: boolean): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_productos_precios')}
             SET etiquetado = ${etiquetado ? 'Etiquetado' : 'No etiquetado'}
           WHERE rowid = ${id}`,
    );
  }
}
