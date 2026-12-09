import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyTx,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/**
 * Las fechas de la cola se guardan en UTC (UTC_TIMESTAMP() del módulo): se muestran y filtran en
 * la hora local del servidor (TZ, sin horario de verano en Colombia).
 */
const DESFASE_MIN = -new Date().getTimezoneOffset();
const local = (col: string) => `DATE_ADD(${col}, INTERVAL ${DESFASE_MIN} MINUTE)`;

const PENDIENTE =
  '(q.data_pending = 1 OR q.price_pending = 1 OR q.image_pending = 1 OR q.stock_pending = 1)';

/** Estados del filtro "Mostrar" de productos.php (custom/integrosecommerce). */
export const ESTADOS_PRODUCTO_TIENDA = [
  'pendientes',
  'errores',
  'sinvincular',
  'omitidos',
  'excluidos',
  'aldia',
] as const;
export type EstadoProductoTienda = (typeof ESTADOS_PRODUCTO_TIENDA)[number];

const CONDICION_ESTADO: Record<EstadoProductoTienda, string> = {
  pendientes: `${PENDIENTE} AND q.no_sync = 0`,
  errores: 'q.error_type IS NOT NULL',
  sinvincular: 'q.store_id IS NULL',
  omitidos: "q.last_action = 'omitido'",
  excluidos: 'q.no_sync = 1',
  aldia: `q.store_id IS NOT NULL AND NOT ${PENDIENTE}`,
};

const siNo = (col: string) => `(CASE WHEN ${col} = 1 THEN 'Sí' ELSE 'No' END)`;
const pendiente = (col: string) => `(CASE WHEN ${col} = 1 THEN 'Pendiente' ELSE 'Enviado' END)`;

/** Columnas de la grilla (SQL fijo; el usuario solo elige campo, operador y valores). */
export const CAMPOS_PRODUCTO_TIENDA = {
  id: { sql: 'p.rowid', tipo: 'numero' },
  ref: { sql: 'p.ref', tipo: 'texto' },
  nombre: { sql: 'p.label', tipo: 'texto' },
  ecommerce: { sql: siNo('ef.ecommerce'), tipo: 'lista', valores: ['Sí', 'No'] },
  estado: {
    sql: `(CASE WHEN q.no_sync = 1 THEN 'excluidos' WHEN q.error_type IS NOT NULL THEN 'errores'
            WHEN q.last_action = 'omitido' THEN 'omitidos' WHEN ${PENDIENTE} THEN 'pendientes'
            WHEN q.store_id IS NULL THEN 'sinvincular' ELSE 'aldia' END)`,
    tipo: 'lista',
    valores: ESTADOS_PRODUCTO_TIENDA,
    // Mismas condiciones que productos.php (un producto puede cumplir varias).
    condicion: (v: string) => sql.raw(`(${CONDICION_ESTADO[v as EstadoProductoTienda]})`),
    ordenable: false,
  },
  datos: { sql: pendiente('q.data_pending'), tipo: 'lista', valores: ['Pendiente', 'Enviado'] },
  fechaDatos: { sql: local('q.date_data'), tipo: 'fecha' },
  precio: { sql: pendiente('q.price_pending'), tipo: 'lista', valores: ['Pendiente', 'Enviado'] },
  fechaPrecio: { sql: local('q.date_price'), tipo: 'fecha' },
  imagen: { sql: pendiente('q.image_pending'), tipo: 'lista', valores: ['Pendiente', 'Enviado'] },
  fechaImagen: { sql: local('q.date_image'), tipo: 'fecha' },
  stock: { sql: pendiente('q.stock_pending'), tipo: 'lista', valores: ['Pendiente', 'Enviado'] },
  fechaStock: { sql: local('q.date_stock'), tipo: 'fecha' },
  idTienda: { sql: 'q.store_id', tipo: 'numero' },
  fechaEnvio: { sql: local('q.date_sync'), tipo: 'fecha' },
  ultimaAccion: { sql: 'q.last_action', tipo: 'texto' },
  error: { sql: 'q.last_error', tipo: 'texto', ordenable: false },
  fechaError: { sql: local('q.date_error'), tipo: 'fecha' },
  intentos: { sql: 'q.attempts', tipo: 'numero' },
  excluido: { sql: siNo('q.no_sync'), tipo: 'lista', valores: ['Sí', 'No'] },
  modificado: { sql: 'q.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoProductoTienda = keyof typeof CAMPOS_PRODUCTO_TIENDA;

export interface ProductoTiendaFila {
  id: number;
  ref: string | null;
  nombre: string | null;
  /** Extrafield "E-Commerce" del producto. */
  ecommerce: boolean;
  /** En la cola (llx_integrosecommerce_product); sin fila, nunca se marcó. */
  enCola: boolean;
  /** Pendiente de enviar cada parte y fecha local ('Y-m-d H:i:s') de su último cambio. */
  datos: boolean;
  fechaDatos: string | null;
  precio: boolean;
  fechaPrecio: string | null;
  imagen: boolean;
  fechaImagen: string | null;
  stock: boolean;
  fechaStock: string | null;
  /** Id del producto en la tienda (null: sin vincular). */
  idTienda: number | null;
  fechaEnvio: string | null;
  ultimaAccion: string | null;
  error: string | null;
  /** 'datos': se reintenta al corregir el producto; 'red': se reintenta solo. */
  tipoError: 'datos' | 'red' | null;
  fechaError: string | null;
  intentos: number;
  excluido: boolean;
}

export interface ResumenColaTienda {
  pendientes: number;
  datos: number;
  precio: number;
  imagen: number;
  stock: number;
  errores: number;
  red: number;
  excluidos: number;
  enTienda: number;
  /** Productos con "E-Commerce" = sí. */
  publicados: number;
}

const COLUMNAS = sql.raw(`p.rowid, p.ref, p.label, ef.ecommerce, q.rowid AS cola,
  q.data_pending, q.price_pending, q.image_pending, q.stock_pending,
  DATE_FORMAT(${local('q.date_data')}, '%Y-%m-%d %H:%i:%s') AS f_data,
  DATE_FORMAT(${local('q.date_price')}, '%Y-%m-%d %H:%i:%s') AS f_price,
  DATE_FORMAT(${local('q.date_image')}, '%Y-%m-%d %H:%i:%s') AS f_image,
  DATE_FORMAT(${local('q.date_stock')}, '%Y-%m-%d %H:%i:%s') AS f_stock,
  DATE_FORMAT(${local('q.date_sync')}, '%Y-%m-%d %H:%i:%s') AS f_sync,
  DATE_FORMAT(${local('q.date_error')}, '%Y-%m-%d %H:%i:%s') AS f_error,
  q.store_id, q.last_action, q.last_error, q.error_type, q.attempts, q.no_sync`);

function aFila(f: Fila): ProductoTiendaFila {
  const tipo = texto(f.error_type);
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    nombre: texto(f.label),
    ecommerce: n(f.ecommerce) === 1,
    enCola: f.cola !== null && f.cola !== undefined,
    datos: n(f.data_pending) === 1,
    fechaDatos: texto(f.f_data),
    precio: n(f.price_pending) === 1,
    fechaPrecio: texto(f.f_price),
    imagen: n(f.image_pending) === 1,
    fechaImagen: texto(f.f_image),
    stock: n(f.stock_pending) === 1,
    fechaStock: texto(f.f_stock),
    idTienda: f.store_id === null || f.store_id === undefined ? null : n(f.store_id),
    fechaEnvio: texto(f.f_sync),
    ultimaAccion: texto(f.last_action),
    error: texto(f.last_error),
    tipoError: tipo === 'datos' || tipo === 'red' ? tipo : null,
    fechaError: texto(f.f_error),
    intentos: n(f.attempts),
    excluido: n(f.no_sync) === 1,
  };
}

/**
 * Cola de productos de la tienda en línea (llx_integrosecommerce_product del módulo
 * integrosecommerce) y los productos con "E-Commerce" (extrafield ecommerce).
 */
@Injectable()
export class ProductosTiendaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, tx?: LegacyTx): Promise<Fila[]> {
    const [r] = await (tx ?? this.db).execute(consulta);
    return r as unknown as Fila[];
  }

  /** Productos de la tienda: con "E-Commerce" o que alguna vez entraron a la cola. */
  private desde(entity: number): SQL {
    return sql`FROM ${t('product')} p
      LEFT JOIN ${t('product_extrafields')} ef ON ef.fk_object = p.rowid
      LEFT JOIN ${t('integrosecommerce_product')} q ON q.fk_product = p.rowid
      WHERE p.entity = ${entity} AND (ef.ecommerce = 1 OR q.rowid IS NOT NULL)`;
  }

  async consultar(
    entity: number,
    c: ConsultaGrilla<CampoProductoTienda>,
  ): Promise<{ filas: ProductoTiendaFila[]; total: number }> {
    const where = condicionesGrilla(CAMPOS_PRODUCTO_TIENDA, c.filtros);
    const desde = this.desde(entity);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total ${desde} AND ${where}`),
      this.filas(
        sql`SELECT ${COLUMNAS} ${desde} AND ${where}
            ORDER BY ${ordenGrilla(CAMPOS_PRODUCTO_TIENDA, c.orden, sql`q.tms DESC, p.rowid DESC`, 'p.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  /** Totales del encabezado de productos.php (toda la cola y los productos con E-Commerce). */
  async resumen(): Promise<ResumenColaTienda> {
    const [[c], [e]] = await Promise.all([
      this.filas(
        sql`SELECT SUM(data_pending OR price_pending OR image_pending OR stock_pending) AS pend,
                   SUM(data_pending) AS datos, SUM(price_pending) AS precio,
                   SUM(image_pending) AS imagen, SUM(stock_pending) AS stock,
                   SUM(error_type = 'datos') AS errores, SUM(error_type = 'red') AS red,
                   SUM(no_sync) AS excluidos, SUM(store_id IS NOT NULL) AS entienda
            FROM ${t('integrosecommerce_product')}`,
      ),
      this.filas(sql`SELECT COUNT(*) AS n FROM ${t('product_extrafields')} WHERE ecommerce = 1`),
    ]);
    return {
      pendientes: n(c?.pend),
      datos: n(c?.datos),
      precio: n(c?.precio),
      imagen: n(c?.imagen),
      stock: n(c?.stock),
      errores: n(c?.errores),
      red: n(c?.red),
      excluidos: n(c?.excluidos),
      enTienda: n(c?.entienda),
      publicados: n(e?.n),
    };
  }

  /**
   * Marca datos, precio, imágenes y stock pendientes (integrosecommerce_mark_product con los cuatro
   * tipos), en orden de id. `conRef`: también actualiza la referencia guardada (como "Encolar todos").
   * Devuelve los productos marcados.
   */
  private async marcar(tx: LegacyTx, filtro: SQL, conRef: boolean): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_product')}
            (fk_product, ref, data_pending, date_data, price_pending, date_price, image_pending,
             date_image, stock_pending, date_stock, attempts, no_sync)
          SELECT p.rowid, p.ref, 1, UTC_TIMESTAMP(), 1, UTC_TIMESTAMP(), 1, UTC_TIMESTAMP(), 1,
                 UTC_TIMESTAMP(), 0, 0
            FROM ${t('product')} p ${filtro} ORDER BY p.rowid
          ON DUPLICATE KEY UPDATE data_pending = 1, date_data = UTC_TIMESTAMP(), price_pending = 1,
            date_price = UTC_TIMESTAMP(), image_pending = 1, date_image = UTC_TIMESTAMP(),
            stock_pending = 1, date_stock = UTC_TIMESTAMP(),
            ${conRef ? sql`ref = VALUES(ref),` : sql``} error_type = NULL, attempts = 0`,
    );
    return productosAfectados(r);
  }

  /** "Marcar como pendientes" de los productos elegidos. */
  marcarPendientes(tx: LegacyTx, entity: number, ids: number[]): Promise<number> {
    return this.marcar(tx, sql`WHERE p.entity = ${entity} AND p.rowid IN (${lista(ids)})`, false);
  }

  /** "Encolar todos los de E-Commerce". */
  marcarTodos(tx: LegacyTx, entity: number): Promise<number> {
    return this.marcar(
      tx,
      sql`JOIN ${t('product_extrafields')} ef ON ef.fk_object = p.rowid
          WHERE ef.ecommerce = 1 AND p.entity = ${entity}`,
      true,
    );
  }

  /** Excluir (o incluir de nuevo) de la sincronización automática. */
  async excluir(tx: LegacyTx, entity: number, ids: number[], excluir: boolean): Promise<number> {
    const valor = excluir ? 1 : 0;
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_product')} (fk_product, no_sync)
          SELECT p.rowid, ${valor} FROM ${t('product')} p
           WHERE p.entity = ${entity} AND p.rowid IN (${lista(ids)}) ORDER BY p.rowid
          ON DUPLICATE KEY UPDATE no_sync = ${valor}`,
    );
    return productosAfectados(r);
  }

  /**
   * Constantes del módulo (llx_const). La entidad 1 gana sobre la 0, como Conf::setValues(); se
   * leen aquí y no con ConstantesService para que el dominio no dependa de otros (lo importan
   * facturación e inventario).
   */
  async constantes(nombres: string[]): Promise<Map<string, string>> {
    const filas = await this.filas(
      sql`SELECT name, value FROM ${t('const')}
           WHERE name IN (${sql.join(
             nombres.map((x) => sql`${x}`),
             sql`, `,
           )}) AND entity IN (0, 1) ORDER BY entity`,
    );
    return new Map(filas.map((f) => [String(f.name), texto(f.value) ?? '']));
  }

  /** Cuántos de esos ids son productos de la entidad. */
  async existentes(entity: number, ids: number[]): Promise<number> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('product')} WHERE entity = ${entity} AND rowid IN (${lista(ids)})`,
    );
    return n(f?.n);
  }
}

/**
 * Filas tocadas de un INSERT … ON DUPLICATE KEY: MySQL cuenta 1 por fila nueva, 2 por fila cambiada
 * y 0 por fila igual; aquí se cuentan productos (nuevas + cambiadas + iguales) con `info`.
 */
function productosAfectados(r: unknown): number {
  const info = (r as { info?: string } | undefined)?.info ?? '';
  const m = /Records:\s*(\d+)/.exec(info);
  return m ? Number(m[1]) : Number((r as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
}
