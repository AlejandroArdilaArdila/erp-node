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
import { local, localTexto } from './fechas-tienda.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;

/** La fecha de hoy en hora local (CURDATE() de la base es UTC: desde las 7 p. m. ya es mañana). */
const HOY = `DATE(${local('UTC_TIMESTAMP()')})`;

/**
 * Las que envía la tarea (EcommerceSync::syncChangedPromotions): las activas de descuento
 * porcentual vigentes que nunca se enviaron, y las que cambiaron después de su último envío.
 * Corrige el ERP clásico: comparaba con CURDATE() (UTC) y no volvía a intentar una promoción cuyo
 * primer envío falló aunque se corrigiera (solo miraba las que ya tenían id de la tienda).
 */
const PENDIENTE = `((s.rowid IS NULL AND pr.status = 2 AND pr.discount_type = 1
  AND (pr.date_end IS NULL OR DATE(pr.date_end) >= ${HOY}))
  OR (s.rowid IS NOT NULL AND pr.tms > s.tms))`;

/** Condición de promoción pendiente (alias pr de la promoción y s de su fila en la cola). */
export const pendientePromocion = () => sql.raw(PENDIENTE);

/** Activa de descuento porcentual vigente (alias pr). */
export const activaPorcentaje = () =>
  sql.raw(`(pr.status = 2 AND pr.discount_type = 1
    AND (pr.date_end IS NULL OR DATE(pr.date_end) >= ${HOY}))`);

/** Situación de la promoción frente a la tienda. */
export const ESTADOS_PROMOCION_TIENDA = [
  'pendiente',
  'enviada',
  'error',
  'noSeEnvia',
  'sinEnviar',
  'borrada',
] as const;
export type EstadoPromocionTienda = (typeof ESTADOS_PROMOCION_TIENDA)[number];

const CASO = `(CASE WHEN ${PENDIENTE} THEN 'pendiente'
  WHEN s.last_error IS NOT NULL THEN 'error'
  WHEN s.store_id IS NOT NULL THEN 'enviada'
  WHEN s.last_action = 'borrado' THEN 'borrada'
  WHEN pr.discount_type <> 1 THEN 'noSeEnvia' ELSE 'sinEnviar' END)`;

export const CAMPOS_PROMOCION_TIENDA = {
  id: { sql: 'pr.rowid', tipo: 'numero' },
  codigo: { sql: 'pr.code', tipo: 'texto' },
  descripcion: { sql: 'pr.description', tipo: 'texto' },
  activa: {
    sql: "(CASE WHEN pr.status = 2 THEN 'Sí' ELSE 'No' END)",
    tipo: 'lista',
    valores: ['Sí', 'No'],
  },
  porcentaje: {
    sql: "(CASE WHEN pr.discount_type = 1 THEN 'Sí' ELSE 'No' END)",
    tipo: 'lista',
    valores: ['Sí', 'No'],
  },
  descuento: { sql: 'pr.discount', tipo: 'numero' },
  inicio: { sql: 'pr.date_start', tipo: 'fecha' },
  fin: { sql: 'pr.date_end', tipo: 'fecha' },
  productos: {
    sql: `(SELECT COUNT(*) FROM ${P}integros_promociones_products pp WHERE pp.fk_prom = pr.rowid)`,
    tipo: 'numero',
  },
  estado: { sql: CASO, tipo: 'lista', valores: ESTADOS_PROMOCION_TIENDA, ordenable: false },
  idTienda: { sql: 's.store_id', tipo: 'numero' },
  ultimaAccion: { sql: 's.last_action', tipo: 'texto' },
  fechaEnvio: { sql: local('s.date_sync'), tipo: 'fecha' },
  error: { sql: 's.last_error', tipo: 'texto', ordenable: false },
} satisfies Record<string, CampoGrilla>;
export type CampoPromocionTienda = keyof typeof CAMPOS_PROMOCION_TIENDA;

export interface PromocionTiendaFila {
  id: number;
  codigo: string | null;
  descripcion: string | null;
  /** Estado del ERP (2 = activa). */
  estadoErp: number;
  /** 1 = descuento porcentual: la única que se envía. */
  tipo: number;
  descuento: string | null;
  /** 'Y-m-d H:i' (hora local, como las guarda integros). */
  inicio: string | null;
  fin: string | null;
  productos: number;
  estado: EstadoPromocionTienda;
  idTienda: number | null;
  ultimaAccion: string | null;
  /** 'Y-m-d H:i:s' local. */
  fechaEnvio: string | null;
  error: string | null;
  fechaError: string | null;
}

export interface ResumenPromocionesTienda {
  pendientes: number;
  enviadas: number;
  errores: number;
  /** Activas de descuento porcentual vigentes (las que van a la tienda). */
  activasPorcentaje: number;
}

const COLUMNAS = sql.raw(`pr.rowid, pr.code, pr.description, pr.status, pr.discount_type,
  CAST(pr.discount AS CHAR) AS discount,
  DATE_FORMAT(pr.date_start, '%Y-%m-%d %H:%i') AS inicio,
  DATE_FORMAT(pr.date_end, '%Y-%m-%d %H:%i') AS fin,
  ${CAMPOS_PROMOCION_TIENDA.productos.sql} AS productos, ${CASO} AS estado,
  s.store_id, s.last_action, ${localTexto('s.date_sync')} AS f_sync, s.last_error,
  ${localTexto('s.date_error')} AS f_error`);

function aFila(f: Fila): PromocionTiendaFila {
  return {
    id: n(f.rowid),
    codigo: texto(f.code),
    descripcion: texto(f.description),
    estadoErp: n(f.status),
    tipo: n(f.discount_type),
    descuento: texto(f.discount),
    inicio: texto(f.inicio),
    fin: texto(f.fin),
    productos: n(f.productos),
    estado: (texto(f.estado) ?? 'sinEnviar') as EstadoPromocionTienda,
    idTienda: f.store_id === null || f.store_id === undefined ? null : n(f.store_id),
    ultimaAccion: texto(f.last_action),
    fechaEnvio: texto(f.f_sync),
    error: texto(f.last_error),
    fechaError: texto(f.f_error),
  };
}

/** Promociones de integros y su estado en la tienda (llx_integrosecommerce_promotion). */
@Injectable()
export class PromocionesTiendaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private readonly desde = sql`FROM ${t('integros_promociones')} pr
    LEFT JOIN ${t('integrosecommerce_promotion')} s ON s.fk_prom = pr.rowid`;

  async consultar(
    c: ConsultaGrilla<CampoPromocionTienda>,
  ): Promise<{ filas: PromocionTiendaFila[]; total: number }> {
    const where = condicionesGrilla(CAMPOS_PROMOCION_TIENDA, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total ${this.desde} WHERE ${where}`),
      this.filas(
        sql`SELECT ${COLUMNAS} ${this.desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_PROMOCION_TIENDA, c.orden, sql`pr.rowid DESC`, 'pr.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  async resumen(): Promise<ResumenPromocionesTienda> {
    const [f] = await this.filas(
      sql`SELECT SUM(${sql.raw(PENDIENTE)}) AS pendientes,
                 SUM(s.store_id IS NOT NULL) AS enviadas, SUM(s.last_error IS NOT NULL) AS errores,
                 SUM(${activaPorcentaje()}) AS activas
          ${this.desde}`,
    );
    return {
      pendientes: n(f?.pendientes),
      enviadas: n(f?.enviadas),
      errores: n(f?.errores),
      activasPorcentaje: n(f?.activas),
    };
  }

  /** Cuántas de esas promociones existen. */
  async existentes(ids: number[]): Promise<number> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('integros_promociones')}
           WHERE rowid IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})`,
    );
    return n(f?.n);
  }

  /** INTEGROSECOMMERCE_PROMOCIONES_MANUAL: la tarea programada no envía promociones. */
  async envioManual(): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT value FROM ${t('const')} WHERE name = 'INTEGROSECOMMERCE_PROMOCIONES_MANUAL'
           AND entity IN (0, 1) ORDER BY entity DESC LIMIT 1`,
    );
    return (Number.parseInt(texto(f?.value) ?? '0', 10) || 0) !== 0;
  }
}
