import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
  sqlCodigosBarras,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/**
 * Costo unitario para valorizar: el promedio ponderado (pmp) o, si no tiene (908 productos de
 * mercaboy), el precio de costo de la ficha.
 */
const COSTO_UNITARIO = `COALESCE(NULLIF(p.pmp, 0), p.cost_price, 0)`;

// ── Bodegas (reemplaza product/stock/list.php y listAlmacenes de integros) ─────────────────

const EXISTENCIAS_BODEGA = (expr: string) =>
  `(SELECT ${expr} FROM ${P}product_stock ps JOIN ${P}product p ON p.rowid = ps.fk_product
     WHERE ps.fk_entrepot = e.rowid)`;

export const CAMPOS_BODEGA = {
  id: { sql: 'e.rowid', tipo: 'numero' },
  ref: { sql: 'e.ref', tipo: 'texto' },
  descripcion: { sql: 'e.description', tipo: 'texto' },
  lugar: { sql: 'e.lieu', tipo: 'texto' },
  ciudad: { sql: 'e.town', tipo: 'texto' },
  padre: { sql: 'ep.ref', tipo: 'texto' },
  // 0 cerrada, 1 abierta, 2 abierta solo para movimientos internos (Entrepot::STATUS_*).
  estado: { sql: 'e.statut', tipo: 'lista', valores: ['1', '2', '0'] },
  productos: {
    sql: EXISTENCIAS_BODEGA('COUNT(*)').replace('WHERE', 'WHERE ps.reel <> 0 AND'),
    tipo: 'numero',
  },
  unidades: { sql: EXISTENCIAS_BODEGA('COALESCE(SUM(ps.reel), 0)'), tipo: 'numero' },
  valorCosto: {
    sql: EXISTENCIAS_BODEGA(`COALESCE(SUM(ps.reel * ${COSTO_UNITARIO}), 0)`),
    tipo: 'numero',
  },
  valorVenta: {
    sql: EXISTENCIAS_BODEGA('COALESCE(SUM(ps.reel * p.price_ttc), 0)'),
    tipo: 'numero',
  },
  creada: { sql: 'e.datec', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoBodega = keyof typeof CAMPOS_BODEGA;

export interface BodegaFila {
  id: number;
  ref: string;
  descripcion: string | null;
  lugar: string | null;
  ciudad: string | null;
  padre: string | null;
  estado: number;
  productos: number;
  /** Textos decimales. */
  unidades: string;
  valorCosto: string;
  valorVenta: string;
  creada: string | null;
}

// ── Movimientos (reemplaza product/stock/movement_list.php y listMovimientos de integros) ──

/**
 * Causa del movimiento (como CAUSA_SQL de integros): la asignada (extrafield tipo_causa) o una
 * automática por su origen: venta (factura o pedido de cliente) o compra (de proveedor).
 */
const CAUSA = `COALESCE(smef.tipo_causa, CASE
  WHEN m.origintype IN ('facture','commande','shipping','expedition') THEN 'venta'
  WHEN m.origintype IN ('facturefournisseur','invoice_supplier','commandefournisseur','order_supplier','reception') THEN 'compra'
  ELSE 'correccion' END)`;
/** Un movimiento con documento de origen (salvo toma física) se contabiliza con ese documento. */
const CONTABILIZADO = `(CASE WHEN m.fk_origin > 0 AND COALESCE(m.origintype, '') <> 'tomafisica'
  THEN 1 ELSE COALESCE(smef.contabilizado, 0) END)`;
/** Referencia del documento de origen (subconsultas: solo se calculan para las filas de la página). */
const ORIGEN = `(CASE m.origintype
  WHEN 'facture' THEN (SELECT o.ref FROM ${P}facture o WHERE o.rowid = m.fk_origin)
  WHEN 'commande' THEN (SELECT o.ref FROM ${P}commande o WHERE o.rowid = m.fk_origin)
  WHEN 'commandefournisseur' THEN (SELECT o.ref FROM ${P}commande_fournisseur o WHERE o.rowid = m.fk_origin)
  WHEN 'facturefournisseur' THEN (SELECT o.ref FROM ${P}facture_fourn o WHERE o.rowid = m.fk_origin)
  WHEN 'invoice_supplier' THEN (SELECT o.ref FROM ${P}facture_fourn o WHERE o.rowid = m.fk_origin)
  WHEN 'reception' THEN (SELECT o.ref FROM ${P}reception o WHERE o.rowid = m.fk_origin)
  WHEN 'tomafisica' THEN (SELECT o.ref FROM ${P}integros_tomafisica o WHERE o.rowid = m.fk_origin)
  ELSE NULL END)`;

/** Códigos de barras del producto (varios por producto, separados por ", "). */
const CODIGOS = sqlCodigosBarras('p');

export const CAMPOS_MOVIMIENTO = {
  id: { sql: 'm.rowid', tipo: 'numero' },
  fecha: { sql: 'm.datem', tipo: 'fecha' },
  bodega: { sql: 'e.ref', tipo: 'texto' },
  ref: { sql: 'p.ref', tipo: 'texto' },
  producto: { sql: 'p.label', tipo: 'texto' },
  codigoBarras: { sql: CODIGOS, tipo: 'texto', ordenable: false },
  // 0 entrada manual, 1 salida manual, 2 salida, 3 entrada (MouvementStock).
  tipo: { sql: 'm.type_mouvement', tipo: 'lista', valores: ['0', '1', '2', '3'] },
  cantidad: { sql: 'm.value', tipo: 'numero' },
  costo: { sql: 'm.price', tipo: 'numero' },
  causa: { sql: CAUSA, tipo: 'texto' },
  etiqueta: { sql: 'm.label', tipo: 'texto' },
  codigoInventario: { sql: 'm.inventorycode', tipo: 'texto' },
  lote: { sql: 'm.batch', tipo: 'texto' },
  usuario: { sql: 'u.login', tipo: 'texto' },
  contabilizado: { sql: CONTABILIZADO, tipo: 'lista', valores: ['1', '0'] },
  notaContable: { sql: 'inc.ref', tipo: 'texto' },
  origen: { sql: ORIGEN, tipo: 'texto', ordenable: false },
} satisfies Record<string, CampoGrilla>;
export type CampoMovimiento = keyof typeof CAMPOS_MOVIMIENTO;

const DESDE_MOVIMIENTO = sql.raw(`${P}stock_mouvement m
  LEFT JOIN ${P}product p ON p.rowid = m.fk_product
  LEFT JOIN ${P}entrepot e ON e.rowid = m.fk_entrepot
  LEFT JOIN ${P}user u ON u.rowid = m.fk_user_author
  LEFT JOIN ${P}stock_mouvement_extrafields smef ON smef.fk_object = m.rowid
  LEFT JOIN ${P}integros_notas_contables inc ON inc.rowid = smef.fk_nota_contable`);

export interface MovimientoFila {
  id: number;
  /** 'Y-m-d H:i:s', hora local. */
  fecha: string | null;
  idBodega: number;
  bodega: string | null;
  idProducto: number;
  ref: string | null;
  producto: string | null;
  codigoBarras: string | null;
  tipo: number;
  /** Texto decimal (negativo = sale). */
  cantidad: string;
  costo: string | null;
  causa: string;
  etiqueta: string | null;
  codigoInventario: string | null;
  lote: string | null;
  usuario: string | null;
  contabilizado: boolean;
  notaContable: string | null;
  origen: string | null;
  tipoOrigen: string | null;
}

// ── Existencias (producto por bodega; reemplaza product/stock/product.php en lista) ────────

const ESTADO_EXISTENCIA = `(CASE WHEN ps.reel < 0 THEN 'negativo'
  WHEN p.seuil_stock_alerte IS NOT NULL AND ps.reel < p.seuil_stock_alerte THEN 'bajo'
  ELSE 'normal' END)`;

export const CAMPOS_EXISTENCIA = {
  id: { sql: 'ps.rowid', tipo: 'numero' },
  ref: { sql: 'p.ref', tipo: 'texto' },
  producto: { sql: 'p.label', tipo: 'texto' },
  codigoBarras: { sql: CODIGOS, tipo: 'texto', ordenable: false },
  bodega: { sql: 'e.ref', tipo: 'texto' },
  cantidad: { sql: 'ps.reel', tipo: 'numero' },
  alerta: { sql: 'p.seuil_stock_alerte', tipo: 'numero' },
  deseado: { sql: 'p.desiredstock', tipo: 'numero' },
  costoUnitario: { sql: COSTO_UNITARIO, tipo: 'numero' },
  valorCosto: { sql: `ps.reel * ${COSTO_UNITARIO}`, tipo: 'numero' },
  precioVenta: { sql: 'p.price_ttc', tipo: 'numero' },
  valorVenta: { sql: 'ps.reel * p.price_ttc', tipo: 'numero' },
  estado: {
    sql: ESTADO_EXISTENCIA,
    tipo: 'lista',
    valores: ['negativo', 'bajo', 'normal'],
  },
  enVenta: { sql: 'p.tosell', tipo: 'lista', valores: ['1', '0'] },
} satisfies Record<string, CampoGrilla>;
export type CampoExistencia = keyof typeof CAMPOS_EXISTENCIA;

const DESDE_EXISTENCIA = sql.raw(`${P}product_stock ps
  JOIN ${P}product p ON p.rowid = ps.fk_product
  JOIN ${P}entrepot e ON e.rowid = ps.fk_entrepot`);

export interface ExistenciaFila {
  id: number;
  idProducto: number;
  ref: string;
  producto: string | null;
  codigoBarras: string | null;
  idBodega: number;
  bodega: string;
  /** Textos decimales. */
  cantidad: string;
  alerta: string | null;
  deseado: string | null;
  costoUnitario: string;
  valorCosto: string;
  precioVenta: string;
  valorVenta: string;
  estado: 'negativo' | 'bajo' | 'normal';
  enVenta: boolean;
}

/** Consultas de Stock y almacenes de la aplicación web (grillas). Solo lectura. */
export interface ProductoParaDocumento {
  id: number;
  ref: string;
  nombre: string;
  descripcion: string;
  servicio: boolean;
  /** llx_product.tobatch: 0 sin lote, 1 lotes, 2 serie única. */
  porLotes: number;
  base: 'HT' | 'TTC';
  iva: string;
  precio: string;
  precioConIva: string;
  stock: string;
}

export interface LoteDisponible {
  id: number;
  lote: string;
  cantidad: string;
  vence: string | null;
  almacen: string;
}

@Injectable()
export class ConsultaStockRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private async pagina(
    desde: SQL,
    where: SQL,
    columnas: SQL,
    orden: SQL,
    c: ConsultaGrilla,
  ): Promise<{ total: number; filas: Fila[] }> {
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${desde} WHERE ${where}`),
      this.filas(
        sql`SELECT ${columnas} FROM ${desde} WHERE ${where} ORDER BY ${orden}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas };
  }

  async bodegas(
    c: ConsultaGrilla<CampoBodega>,
    entity: number,
  ): Promise<{ filas: BodegaFila[]; total: number }> {
    const r = await this.pagina(
      sql.raw(`${P}entrepot e LEFT JOIN ${P}entrepot ep ON ep.rowid = e.fk_parent`),
      sql`e.entity IN (0, ${entity}) AND ${condicionesGrilla(CAMPOS_BODEGA, c.filtros)}`,
      sql.raw(`e.rowid AS id, e.ref, e.description AS descripcion, e.lieu AS lugar,
        e.town AS ciudad, ep.ref AS padre, e.statut AS estado,
        ${CAMPOS_BODEGA.productos.sql} AS productos,
        CAST(${CAMPOS_BODEGA.unidades.sql} AS DECIMAL(24,4)) AS unidades,
        CAST(${CAMPOS_BODEGA.valorCosto.sql} AS DECIMAL(24,2)) AS valorCosto,
        CAST(${CAMPOS_BODEGA.valorVenta.sql} AS DECIMAL(24,2)) AS valorVenta,
        DATE_FORMAT(e.datec, '%Y-%m-%d %H:%i:%s') AS creada`),
      ordenGrilla(CAMPOS_BODEGA, c.orden, sql`e.ref`, 'e.rowid'),
      c,
    );
    return {
      total: r.total,
      filas: r.filas.map((f) => ({
        id: n(f.id),
        ref: texto(f.ref) ?? '',
        descripcion: texto(f.descripcion),
        lugar: texto(f.lugar),
        ciudad: texto(f.ciudad),
        padre: texto(f.padre),
        estado: n(f.estado),
        productos: n(f.productos),
        unidades: texto(f.unidades) ?? '0',
        valorCosto: texto(f.valorCosto) ?? '0.00',
        valorVenta: texto(f.valorVenta) ?? '0.00',
        creada: texto(f.creada),
      })),
    };
  }

  /**
   * Movimientos. Orden por defecto: los más recientes por id (llave primaria), no por fecha:
   * llx_stock_mouvement no tiene índice de fecha y ordenar por datem recorre toda la tabla
   * (integros lo forzaba con FORCE INDEX de un índice que aquí no existe).
   */
  async movimientos(
    c: ConsultaGrilla<CampoMovimiento>,
    entity: number,
  ): Promise<{ filas: MovimientoFila[]; total: number }> {
    const r = await this.pagina(
      DESDE_MOVIMIENTO,
      sql`(e.entity IS NULL OR e.entity IN (0, ${entity}))
          AND ${condicionesGrilla(CAMPOS_MOVIMIENTO, c.filtros)}`,
      sql.raw(`m.rowid AS id, DATE_FORMAT(m.datem, '%Y-%m-%d %H:%i:%s') AS fecha,
        m.fk_entrepot AS idBodega, e.ref AS bodega, m.fk_product AS idProducto, p.ref,
        p.label AS producto, ${CODIGOS} AS codigoBarras, m.type_mouvement AS tipo,
        CAST(m.value AS DECIMAL(24,4)) AS cantidad, CAST(m.price AS DECIMAL(24,2)) AS costo,
        ${CAUSA} AS causa, m.label AS etiqueta, m.inventorycode AS codigoInventario,
        m.batch AS lote, u.login AS usuario, ${CONTABILIZADO} AS contabilizado,
        inc.ref AS notaContable, ${ORIGEN} AS origen, m.origintype AS tipoOrigen`),
      ordenGrilla(CAMPOS_MOVIMIENTO, c.orden, sql`m.rowid DESC`, 'm.rowid DESC'),
      c,
    );
    return {
      total: r.total,
      filas: r.filas.map((f) => ({
        id: n(f.id),
        fecha: texto(f.fecha),
        idBodega: n(f.idBodega),
        bodega: texto(f.bodega),
        idProducto: n(f.idProducto),
        ref: texto(f.ref),
        producto: texto(f.producto),
        codigoBarras: texto(f.codigoBarras),
        tipo: n(f.tipo),
        cantidad: texto(f.cantidad) ?? '0',
        costo: texto(f.costo),
        causa: texto(f.causa) ?? 'correccion',
        etiqueta: texto(f.etiqueta),
        codigoInventario: texto(f.codigoInventario),
        lote: texto(f.lote),
        usuario: texto(f.usuario),
        contabilizado: n(f.contabilizado) === 1,
        notaContable: texto(f.notaContable),
        origen: texto(f.origen),
        tipoOrigen: texto(f.tipoOrigen),
      })),
    };
  }

  async existencias(
    c: ConsultaGrilla<CampoExistencia>,
    entity: number,
  ): Promise<{ filas: ExistenciaFila[]; total: number }> {
    const r = await this.pagina(
      DESDE_EXISTENCIA,
      sql`p.entity IN (0, ${entity}) AND ${condicionesGrilla(CAMPOS_EXISTENCIA, c.filtros)}`,
      sql.raw(`ps.rowid AS id, p.rowid AS idProducto, p.ref, p.label AS producto,
        ${CODIGOS} AS codigoBarras, e.rowid AS idBodega, e.ref AS bodega,
        CAST(ps.reel AS DECIMAL(24,4)) AS cantidad,
        CAST(p.seuil_stock_alerte AS DECIMAL(24,4)) AS alerta,
        CAST(p.desiredstock AS DECIMAL(24,4)) AS deseado,
        CAST(${COSTO_UNITARIO} AS DECIMAL(24,2)) AS costoUnitario,
        CAST(ps.reel * ${COSTO_UNITARIO} AS DECIMAL(24,2)) AS valorCosto,
        CAST(p.price_ttc AS DECIMAL(24,2)) AS precioVenta,
        CAST(ps.reel * p.price_ttc AS DECIMAL(24,2)) AS valorVenta,
        ${ESTADO_EXISTENCIA} AS estado, p.tosell`),
      ordenGrilla(CAMPOS_EXISTENCIA, c.orden, sql`p.ref, e.ref`, 'ps.rowid'),
      c,
    );
    return {
      total: r.total,
      filas: r.filas.map((f) => ({
        id: n(f.id),
        idProducto: n(f.idProducto),
        ref: texto(f.ref) ?? '',
        producto: texto(f.producto),
        codigoBarras: texto(f.codigoBarras),
        idBodega: n(f.idBodega),
        bodega: texto(f.bodega) ?? '',
        cantidad: texto(f.cantidad) ?? '0',
        alerta: texto(f.alerta),
        deseado: texto(f.deseado),
        costoUnitario: texto(f.costoUnitario) ?? '0.00',
        valorCosto: texto(f.valorCosto) ?? '0.00',
        precioVenta: texto(f.precioVenta) ?? '0.00',
        valorVenta: texto(f.valorVenta) ?? '0.00',
        estado: (texto(f.estado) ?? 'normal') as ExistenciaFila['estado'],
        enVenta: n(f.tosell) === 1,
      })),
    };
  }

  /** Causas de stock de integros (catálogo) más las automáticas. */
  async causas(): Promise<Array<{ codigo: string; nombre: string }>> {
    const filas = await this.filas(
      sql`SELECT codigo, nombre FROM ${sql.raw(`${P}integros_causas_stock`)} ORDER BY nombre`,
    );
    return [
      ...filas.map((f) => ({ codigo: texto(f.codigo) ?? '', nombre: texto(f.nombre) ?? '' })),
      { codigo: 'venta', nombre: 'Venta' },
      { codigo: 'compra', nombre: 'Compra' },
    ];
  }

  /** Resumen para las tarjetas de arriba: bodegas, productos con existencias y valor total. */
  async resumen(entity: number) {
    const [f] = await this.filas(
      sql.raw(`SELECT
        (SELECT COUNT(*) FROM ${P}entrepot WHERE entity IN (0, ${Number(entity)})) AS bodegas,
        (SELECT COUNT(DISTINCT ps.fk_product) FROM ${P}product_stock ps WHERE ps.reel <> 0) AS productos,
        (SELECT COUNT(*) FROM ${P}product_stock ps WHERE ps.reel < 0) AS negativos,
        (SELECT CAST(COALESCE(SUM(ps.reel * ${COSTO_UNITARIO}), 0) AS DECIMAL(24,2))
           FROM ${P}product_stock ps JOIN ${P}product p ON p.rowid = ps.fk_product
          WHERE ps.reel > 0) AS valorCosto`),
    );
    return {
      bodegas: n(f?.bodegas),
      productos: n(f?.productos),
      negativos: n(f?.negativos),
      valorCosto: texto(f?.valorCosto) ?? '0.00',
    };
  }

  // ── Kárdex ──────────────────────────────────────────────────────────────────────────────

  async producto(id: number, entity: number) {
    const [f] = await this.filas(
      sql`SELECT rowid, ref, label, CAST(COALESCE(pmp, 0) AS DECIMAL(24,8)) AS pmp
          FROM ${sql.raw(`${P}product`)} WHERE rowid = ${id} AND entity IN (0, ${entity})`,
    );
    return f
      ? {
          id: n(f.rowid),
          ref: texto(f.ref) ?? '',
          nombre: texto(f.label),
          pmp: texto(f.pmp) ?? '0',
        }
      : null;
  }

  /** Toda la historia del producto (o de una bodega) hasta `hasta`, en orden cronológico. */
  async historiaProducto(id: number, bodega: number | null, hasta: string | null) {
    const filas = await this.filas(
      sql`SELECT m.rowid AS id, DATE_FORMAT(m.datem, '%Y-%m-%d %H:%i:%s') AS fecha,
                 CAST(m.value AS DECIMAL(24,8)) AS cantidad,
                 CAST(COALESCE(m.price, 0) AS DECIMAL(24,8)) AS precio,
                 m.type_mouvement AS tipo, COALESCE(${sql.raw(ORIGEN)}, m.inventorycode) AS documento,
                 m.origintype AS tipoOrigen, ${sql.raw(CAUSA)} AS causa, m.label AS etiqueta,
                 e.ref AS bodega, u.login AS usuario
          FROM ${DESDE_MOVIMIENTO}
          WHERE m.fk_product = ${id}
            ${bodega ? sql`AND m.fk_entrepot = ${bodega}` : sql``}
            ${hasta ? sql`AND m.datem <= ${`${hasta} 23:59:59`}` : sql``}
          ORDER BY m.datem, m.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.id),
      fecha: texto(f.fecha) ?? '',
      cantidad: texto(f.cantidad) ?? '0',
      precio: texto(f.precio) ?? '0',
      tipo: n(f.tipo),
      documento: texto(f.documento),
      tipoOrigen: texto(f.tipoOrigen),
      causa: texto(f.causa) ?? 'correccion',
      etiqueta: texto(f.etiqueta),
      bodega: texto(f.bodega),
      usuario: texto(f.usuario),
    }));
  }

  // ── Para otros dominios (dotación de nómina) ─────────────────────────────────────────────

  /** Bodegas abiertas (statut = 1) de la entidad, por ref. */
  async bodegasAbiertas(entity: number) {
    const filas = await this.filas(
      sql`SELECT rowid, ref, lieu FROM ${sql.raw(`${P}entrepot`)}
          WHERE entity IN (0, ${entity}) AND statut = 1 ORDER BY ref`,
    );
    return filas.map((f) => ({ id: n(f.rowid), ref: texto(f.ref) ?? '', lugar: texto(f.lieu) }));
  }

  /** Existencia (reel, texto decimal) de cada producto en una bodega; sin fila no aparece. */
  async existenciasEn(productos: readonly number[], bodega: number) {
    if (productos.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT fk_product, CAST(reel AS CHAR) AS reel FROM ${sql.raw(`${P}product_stock`)}
          WHERE fk_entrepot = ${bodega}
            AND fk_product IN (${sql.join(
              productos.map((p) => sql`${p}`),
              sql`, `,
            )})`,
    );
    return filas.map((f) => ({ id: n(f.fk_product), existencia: texto(f.reel) ?? '0' }));
  }

  /** Número de lote (llx_product_batch.batch) de cada lote pedido. */
  async lotesPorIds(ids: readonly number[]) {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT rowid, batch FROM ${sql.raw(`${P}product_batch`)}
          WHERE rowid IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
    return filas.map((f) => ({ id: n(f.rowid), lote: texto(f.batch) ?? '' }));
  }

  /** Ref, nombre, tipo (0 producto, 1 servicio) y si va por lotes de los productos de la entidad. */
  async productosPorIds(ids: readonly number[], entity: number) {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT rowid, ref, label, fk_product_type, tobatch FROM ${sql.raw(`${P}product`)}
          WHERE entity IN (0, ${entity})
            AND rowid IN (${sql.join(
              ids.map((p) => sql`${p}`),
              sql`, `,
            )})`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      tipo: n(f.fk_product_type),
      porLotes: n(f.tobatch) > 0,
    }));
  }

  /**
   * Productos para la línea de un documento (remisiones): por ref, nombre o código de barras
   * (`buscar`), o el producto `id`. Precio, IVA, si va por lotes (tobatch) y existencia total.
   */
  async productosParaDocumento(
    filtro: { buscar: string } | { id: number } | { refs: string[] },
    entity: number,
  ): Promise<ProductoParaDocumento[]> {
    if ('refs' in filtro && filtro.refs.length === 0) return [];
    const condicion =
      'id' in filtro
        ? sql`p.rowid = ${filtro.id}`
        : 'refs' in filtro
          ? sql`p.ref IN (${sql.join(
              filtro.refs.map((r) => sql`${r}`),
              sql`, `,
            )})`
          : (() => {
              const patron = `%${filtro.buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
              return sql`(p.ref LIKE ${patron} OR p.label LIKE ${patron} OR p.barcode LIKE ${patron})`;
            })();
    const filas = await this.filas(
      sql`SELECT p.rowid, p.ref, p.label, p.description, p.fk_product_type, p.tobatch,
                 p.price_base_type, CAST(COALESCE(p.tva_tx, 0) AS DECIMAL(10,4)) AS tva_tx,
                 CAST(COALESCE(p.price, 0) AS DECIMAL(24,8)) AS price,
                 CAST(COALESCE(p.price_ttc, 0) AS DECIMAL(24,8)) AS price_ttc,
                 CAST(COALESCE(p.stock, 0) AS DECIMAL(24,8)) AS stock
          FROM ${sql.raw(`${P}product`)} p
          WHERE p.entity IN (0, ${entity}) AND ${condicion}
          ORDER BY p.ref ${'refs' in filtro ? sql`` : sql`LIMIT 30`}`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      descripcion: texto(f.description) ?? '',
      servicio: n(f.fk_product_type) === 1,
      porLotes: n(f.tobatch),
      base: texto(f.price_base_type) === 'TTC' ? 'TTC' : 'HT',
      iva: texto(f.tva_tx) ?? '0',
      precio: texto(f.price) ?? '0',
      precioConIva: texto(f.price_ttc) ?? '0',
      stock: texto(f.stock) ?? '0',
    }));
  }

  /**
   * Lotes con existencia del producto en los almacenes de la entidad (llx_product_batch), los
   * que vencen primero arriba, como getLotesProducto de integros.
   */
  async lotesDeProducto(idProducto: number, entity: number): Promise<LoteDisponible[]> {
    const filas = await this.filas(
      sql`SELECT pb.rowid, pb.batch, CAST(pb.qty AS DECIMAL(24,8)) AS qty,
                 DATE_FORMAT(pl.eatby, '%Y-%m-%d') AS vence, e.ref AS almacen
          FROM ${sql.raw(`${P}product_batch`)} pb
          JOIN ${sql.raw(`${P}product_stock`)} ps ON ps.rowid = pb.fk_product_stock
          JOIN ${sql.raw(`${P}entrepot`)} e ON e.rowid = ps.fk_entrepot AND e.entity = ${entity}
          LEFT JOIN ${sql.raw(`${P}product_lot`)} pl
            ON pl.fk_product = ps.fk_product AND pl.batch = pb.batch
          WHERE ps.fk_product = ${idProducto} AND pb.qty > 0
          ORDER BY pl.eatby IS NULL, pl.eatby, pb.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      lote: texto(f.batch) ?? '',
      cantidad: texto(f.qty) ?? '0',
      vence: texto(f.vence),
      almacen: texto(f.almacen) ?? '',
    }));
  }

  /** Productos almacenables sin lote por ref, nombre o código de barras, más los de `incluir`. */
  async buscarAlmacenables(buscar: string, incluir: readonly number[], entity: number) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const coincide =
      buscar === ''
        ? null
        : sql`(p.ref LIKE ${patron} OR p.label LIKE ${patron} OR p.barcode LIKE ${patron})`;
    const ids =
      incluir.length > 0
        ? sql`p.rowid IN (${sql.join(
            incluir.map((i) => sql`${i}`),
            sql`, `,
          )})`
        : null;
    const filtro =
      ids && coincide
        ? sql`AND (${ids} OR ${coincide})`
        : ids
          ? sql`AND ${ids}`
          : coincide
            ? sql`AND ${coincide}`
            : sql``;
    const filas = await this.filas(
      sql`SELECT p.rowid, p.ref, p.label FROM ${sql.raw(`${P}product`)} p
          WHERE p.entity IN (0, ${entity}) AND p.fk_product_type = 0 AND p.tobatch = 0 ${filtro}
          ORDER BY p.ref LIMIT 40`,
    );
    return filas.map((f) => ({ id: n(f.rowid), ref: texto(f.ref) ?? '', nombre: texto(f.label) }));
  }

  /** Causas de stock de integros activas con su cuenta contable ([] si el módulo no las tiene). */
  async causasActivas(): Promise<Array<{ codigo: string; nombre: string; cuenta: string | null }>> {
    const [t] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM information_schema.tables
          WHERE table_schema = DATABASE() AND table_name = ${`${P}integros_causas_stock`}`,
    );
    if (!n(t?.n)) return [];
    const filas = await this.filas(
      sql`SELECT codigo, nombre, cuenta_contable FROM ${sql.raw(`${P}integros_causas_stock`)}
          WHERE estado = 1 ORDER BY nombre`,
    );
    return filas.map((f) => ({
      codigo: texto(f.codigo) ?? '',
      nombre: texto(f.nombre) ?? '',
      cuenta: texto(f.cuenta_contable),
    }));
  }

  /** Productos por ref, nombre o código de barras (para elegir el del kárdex). */
  async buscarProductos(buscar: string, entity: number) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const filas = await this.filas(
      sql`SELECT p.rowid, p.ref, p.label FROM ${sql.raw(`${P}product`)} p
          WHERE p.entity IN (0, ${entity}) AND p.fk_product_type = 0
            AND (p.ref LIKE ${patron} OR p.label LIKE ${patron} OR EXISTS (
                 SELECT 1 FROM ${sql.raw(`${P}product_barcode`)} b
                 WHERE b.fk_product = p.rowid AND b.barcode = ${buscar}))
          ORDER BY (p.ref = ${buscar}) DESC, p.label LIMIT 30`,
    );
    return filas.map((f) => ({ id: n(f.rowid), ref: texto(f.ref) ?? '', nombre: texto(f.label) }));
  }
}
