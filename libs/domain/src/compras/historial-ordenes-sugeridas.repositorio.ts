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
  condicionAlcance,
  type AlcanceFacturasProveedor,
} from './facturas-proveedor.repositorio.js';
import {
  ESTADO_ORDEN_SQL,
  ESTADOS_ORDEN,
  type EstadoOrdenCompra,
} from './ordenes-compra.repositorio.js';

const P = PREFIJO_LEGADO;
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null => (texto(v) === '' ? null : texto(v));

/** Períodos del cálculo con que se creó la orden (las claves que guarda integros). */
export const PERIODOS_HISTORIAL = ['week', '15d', 'month'] as const;

/**
 * Columnas del historial de órdenes creadas desde Compras sugeridas (listHistorialOrdenes de
 * integros). La referencia, el estado y el total son los actuales de la orden.
 */
export const CAMPOS_HISTORIAL_ORDENES = {
  id: { sql: 'h.rowid', tipo: 'numero' },
  fecha: { sql: 'h.tms', tipo: 'fecha' },
  usuario: { sql: "COALESCE(u.login, '')", tipo: 'texto' },
  proveedor: { sql: "COALESCE(h.nombre_proveedor, '')", tipo: 'texto' },
  ref: { sql: 'o.ref', tipo: 'texto' },
  almacen: { sql: "COALESCE(h.almacen_label, '')", tipo: 'texto' },
  periodo: { sql: 'h.periodo', tipo: 'lista', valores: PERIODOS_HISTORIAL },
  productos: { sql: 'h.total_productos', tipo: 'numero' },
  total: { sql: 'o.total_ttc', tipo: 'numero' },
  estado: { sql: ESTADO_ORDEN_SQL, tipo: 'lista', valores: ESTADOS_ORDEN },
  facturada: { sql: "IF(o.billed = 1, '1', '0')", tipo: 'lista', valores: ['1', '0'] },
} satisfies Record<string, CampoGrilla>;
export type CampoHistorialOrdenes = keyof typeof CAMPOS_HISTORIAL_ORDENES;

export interface OrdenSugeridaHistorial {
  id: number;
  /** Fecha y hora en que se creó la orden desde la grilla. */
  fecha: string;
  usuario: string | null;
  proveedor: string | null;
  idOrden: number;
  ref: string;
  almacen: string | null;
  periodo: string;
  productos: number;
  total: string;
  estado: EstadoOrdenCompra;
  facturada: boolean;
}

// Solo órdenes que siguen existiendo y del mismo proveedor (como integros): las eliminadas salen.
const DESDE = sql.raw(`${P}integros_compras_ordenes_historial h
  INNER JOIN ${P}commande_fournisseur o ON o.rowid = h.fk_order AND o.fk_soc = h.fk_soc
  LEFT JOIN ${P}commande_fournisseur_extrafields oe ON oe.fk_object = o.rowid
  LEFT JOIN ${P}user u ON u.rowid = h.fk_user`);

const COLUMNAS = sql.raw(`h.rowid AS id, DATE_FORMAT(h.tms, '%Y-%m-%d %H:%i:%s') AS fecha,
  u.login AS usuario, h.nombre_proveedor, h.fk_order, o.ref, h.almacen_label, h.periodo,
  h.total_productos, CAST(o.total_ttc AS DECIMAL(24,2)) AS total, ${ESTADO_ORDEN_SQL} AS estado,
  o.billed`);

/** Historial de órdenes creadas desde Compras sugeridas (llx_integros_compras_ordenes_historial). */
@Injectable()
export class HistorialOrdenesSugeridasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoHistorialOrdenes>,
    alcance: AlcanceFacturasProveedor,
  ): Promise<{ filas: OrdenSugeridaHistorial[]; total: number }> {
    const where = sql`${condicionAlcance(alcance, 'o', 'oe')}
      AND ${condicionesGrilla(CAMPOS_HISTORIAL_ORDENES, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_HISTORIAL_ORDENES, c.orden, sql`h.tms DESC, h.rowid DESC`, 'h.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: Number(conteo[0]?.total ?? 0),
      filas: filas.map((f) => ({
        id: Number(f.id),
        fecha: texto(f.fecha),
        usuario: nulo(f.usuario),
        proveedor: nulo(f.nombre_proveedor),
        idOrden: Number(f.fk_order),
        ref: texto(f.ref),
        almacen: nulo(f.almacen_label),
        periodo: texto(f.periodo),
        productos: Number(f.total_productos ?? 0),
        total: texto(f.total) || '0.00',
        estado: (texto(f.estado) || 'borrador') as EstadoOrdenCompra,
        facturada: Number(f.billed) === 1,
      })),
    };
  }
}
