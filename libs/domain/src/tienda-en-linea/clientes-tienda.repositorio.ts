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
import { local, localTexto } from './fechas-tienda.js';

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

/** Terceros (societe) o contactos (socpeople): los dos elementos de llx_integrosecommerce_customer. */
export const TIPOS_CLIENTE_TIENDA = ['societe', 'contact'] as const;
export type TipoClienteTienda = (typeof TIPOS_CLIENTE_TIENDA)[number];

/** Estados de la fila (clientes.php: pendiente si está marcado y nunca entró a la cola). */
export const ESTADOS_CLIENTE_TIENDA = ['pendiente', 'error', 'omitido', 'enviado'] as const;
export type EstadoClienteTienda = (typeof ESTADOS_CLIENTE_TIENDA)[number];

const PENDIENTE = '(q.pending = 1 OR q.rowid IS NULL)';
const CONDICION_ESTADO: Record<EstadoClienteTienda, string> = {
  pendiente: PENDIENTE,
  error: 'q.error_type IS NOT NULL',
  omitido: `q.last_action = 'omitido' AND NOT ${PENDIENTE}`,
  enviado: `q.store_id IS NOT NULL AND NOT ${PENDIENTE} AND q.error_type IS NULL`,
};

interface Origen {
  tabla: string;
  extra: string;
  alias: string;
  nombre: string;
  documento: string;
  join: string;
}
const ORIGEN: Record<TipoClienteTienda, Origen> = {
  societe: {
    tabla: 'societe',
    extra: 'societe_extrafields',
    alias: 's',
    nombre: 's.nom',
    documento: 's.siren',
    join: '',
  },
  contact: {
    tabla: 'socpeople',
    extra: 'socpeople_extrafields',
    alias: 'c',
    nombre: "TRIM(CONCAT_WS(' ', c.firstname, c.lastname))",
    // Para un contacto, la "segunda columna" de clientes.php es su empresa.
    documento: 'se.nom',
    join: `LEFT JOIN ${P}societe se ON se.rowid = c.fk_soc`,
  },
};

const siNo = (col: string) => `(CASE WHEN ${col} = 1 THEN 'Sí' ELSE 'No' END)`;

/** Columnas de la grilla para cada tipo (SQL fijo). */
export function camposClienteTienda(tipo: TipoClienteTienda) {
  const o = ORIGEN[tipo];
  return {
    id: { sql: `${o.alias}.rowid`, tipo: 'numero' },
    nombre: { sql: o.nombre, tipo: 'texto' },
    correo: { sql: `${o.alias}.email`, tipo: 'texto' },
    documento: { sql: o.documento, tipo: 'texto' },
    marcado: { sql: siNo('ef.sync_ecommerce'), tipo: 'lista', valores: ['Sí', 'No'] },
    estado: {
      sql: `(CASE WHEN ${PENDIENTE} THEN 'pendiente' WHEN q.error_type IS NOT NULL THEN 'error'
              WHEN q.last_action = 'omitido' THEN 'omitido' ELSE 'enviado' END)`,
      tipo: 'lista',
      valores: ESTADOS_CLIENTE_TIENDA,
      condicion: (v: string) => sql.raw(`(${CONDICION_ESTADO[v as EstadoClienteTienda]})`),
      ordenable: false,
    },
    idTienda: { sql: 'q.store_id', tipo: 'numero' },
    fechaCambio: { sql: local('q.date_change'), tipo: 'fecha' },
    fechaEnvio: { sql: local('q.date_sync'), tipo: 'fecha' },
    ultimaAccion: { sql: 'q.last_action', tipo: 'texto' },
    error: { sql: 'q.last_error', tipo: 'texto', ordenable: false },
  } satisfies Record<string, CampoGrilla>;
}
/** Para validar la consulta (los nombres y tipos son los mismos en los dos tipos). */
export const CAMPOS_CLIENTE_TIENDA = camposClienteTienda('societe');
export type CampoClienteTienda = keyof typeof CAMPOS_CLIENTE_TIENDA;

export interface ClienteTiendaFila {
  id: number;
  nombre: string | null;
  correo: string | null;
  /** Documento del tercero o empresa del contacto. */
  documento: string | null;
  /** "Sincronizar a Ecommerce" (extrafield sync_ecommerce). */
  marcado: boolean;
  enCola: boolean;
  pendiente: boolean;
  idTienda: number | null;
  /** Fechas locales 'Y-m-d H:i:s'. */
  fechaCambio: string | null;
  fechaEnvio: string | null;
  ultimaAccion: string | null;
  error: string | null;
  tipoError: string | null;
  fechaError: string | null;
}

export interface ResumenClientesTienda {
  /** Con "Sincronizar a Ecommerce". */
  marcados: number;
  enTienda: number;
  pendientes: number;
  errores: number;
}

function aFila(f: Fila): ClienteTiendaFila {
  const enCola = f.cola !== null && f.cola !== undefined;
  return {
    id: n(f.id),
    nombre: texto(f.nombre),
    correo: texto(f.email),
    documento: texto(f.documento),
    marcado: n(f.sync_ecommerce) === 1,
    enCola,
    pendiente: !enCola || n(f.pending) === 1,
    idTienda: f.store_id === null || f.store_id === undefined ? null : n(f.store_id),
    fechaCambio: texto(f.f_change),
    fechaEnvio: texto(f.f_sync),
    ultimaAccion: texto(f.last_action),
    error: texto(f.last_error),
    tipoError: texto(f.error_type),
    fechaError: texto(f.f_error),
  };
}

/**
 * Cola de clientes de la tienda en línea (llx_integrosecommerce_customer): terceros y contactos
 * con "Sincronizar a Ecommerce" o que alguna vez entraron a la cola.
 */
@Injectable()
export class ClientesTiendaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private desde(tipo: TipoClienteTienda, entity: number): SQL {
    const o = ORIGEN[tipo];
    return sql`FROM ${t(o.tabla)} ${sql.raw(o.alias)}
      LEFT JOIN ${t(o.extra)} ef ON ef.fk_object = ${sql.raw(o.alias)}.rowid
      ${sql.raw(o.join)}
      LEFT JOIN ${t('integrosecommerce_customer')} q
        ON q.element = ${tipo} AND q.fk_object = ${sql.raw(o.alias)}.rowid
      WHERE ${sql.raw(o.alias)}.entity = ${entity} AND (ef.sync_ecommerce = 1 OR q.rowid IS NOT NULL)`;
  }

  async consultar(
    tipo: TipoClienteTienda,
    entity: number,
    c: ConsultaGrilla<CampoClienteTienda>,
  ): Promise<{ filas: ClienteTiendaFila[]; total: number }> {
    const campos = camposClienteTienda(tipo);
    const o = ORIGEN[tipo];
    const where = condicionesGrilla(campos, c.filtros);
    const desde = this.desde(tipo, entity);
    const columnas = sql.raw(`${o.alias}.rowid AS id, ${o.nombre} AS nombre, ${o.alias}.email,
      ${o.documento} AS documento, ef.sync_ecommerce, q.rowid AS cola, q.pending, q.store_id,
      ${localTexto('q.date_change')} AS f_change, ${localTexto('q.date_sync')} AS f_sync,
      ${localTexto('q.date_error')} AS f_error, q.last_action, q.last_error, q.error_type`);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total ${desde} AND ${where}`),
      this.filas(
        sql`SELECT ${columnas} ${desde} AND ${where}
            ORDER BY ${ordenGrilla(campos, c.orden, sql.raw(`nombre, ${o.alias}.rowid`), `${o.alias}.rowid`)}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  async resumen(tipo: TipoClienteTienda, entity: number): Promise<ResumenClientesTienda> {
    const [f] = await this.filas(
      sql`SELECT SUM(ef.sync_ecommerce = 1) AS marcados, SUM(q.store_id IS NOT NULL) AS entienda,
                 SUM(${sql.raw(PENDIENTE)}) AS pendientes, SUM(q.error_type IS NOT NULL) AS errores
          ${this.desde(tipo, entity)}`,
    );
    return {
      marcados: n(f?.marcados),
      enTienda: n(f?.entienda),
      pendientes: n(f?.pendientes),
      errores: n(f?.errores),
    };
  }

  /**
   * integrosecommerce_mark_customer de los elegidos (o de todos los marcados), en orden de id.
   * Devuelve cuántos quedaron pendientes.
   */
  async marcar(
    tx: LegacyTx,
    tipo: TipoClienteTienda,
    entity: number,
    ids: number[] | 'marcados',
  ): Promise<number> {
    const o = ORIGEN[tipo];
    const filtro =
      ids === 'marcados'
        ? sql`JOIN ${t(o.extra)} ef ON ef.fk_object = x.rowid WHERE ef.sync_ecommerce = 1`
        : sql`WHERE x.rowid IN (${lista(ids)})`;
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_customer')} (element, fk_object, pending, date_change)
          SELECT ${tipo}, x.rowid, 1, UTC_TIMESTAMP() FROM ${t(o.tabla)} x ${filtro}
             AND x.entity = ${entity} ORDER BY x.rowid
          ON DUPLICATE KEY UPDATE pending = 1, date_change = UTC_TIMESTAMP(), error_type = NULL`,
    );
    const info = (r as unknown as { info?: string }).info ?? '';
    const m = /Records:\s*(\d+)/.exec(info);
    return m ? Number(m[1]) : 0;
  }

  /** Cuántos de esos ids existen en la entidad. */
  async existentes(tipo: TipoClienteTienda, entity: number, ids: number[]): Promise<number> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t(ORIGEN[tipo].tabla)}
           WHERE entity = ${entity} AND rowid IN (${lista(ids)})`,
    );
    return n(f?.n);
  }
}
