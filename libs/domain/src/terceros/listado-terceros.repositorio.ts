import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

/**
 * Listado de terceros de la aplicación web (reemplaza getListTercerosSF de integros, usado por la
 * grilla de custom/integros/src/societe/list_societeAG.php).
 *
 * Corrige el original (api_terceros.class.php + whereFiltersSyncfusion):
 *  - inyección SQL: las fechas, la columna de orden y el nombre de campo de los filtros iban
 *    pegados al SQL; aquí las columnas salen de `CAMPOS_TERCERO` y los valores son parámetros;
 *  - los filtros con varios valores (filtro tipo Excel: "Bogotá o Cali") se unían con AND y no
 *    devolvían nada; aquí los valores de un filtro se unen con OR y los filtros entre sí con AND;
 *  - `%` y `_` en el texto buscado se escapan (en el original eran comodines);
 *  - naturaleza: un tercero cliente y prospecto (client = 3) contaba como "N/A";
 *  - ciudad: en Colombia `s.town` guarda el rowid de llx_c_ciudades_fe (selector de la ficha) y la
 *    grilla mostraba el número ("169"); aquí se muestra y se filtra por el nombre ("Bogotá, D.C.").
 *    En otros países `s.town` es la ciudad escrita a mano y se usa tal cual;
 *  - sin N+1: el original cargaba el tercero completo por cada fila para sus campos extra.
 */

export type TipoCampo = 'texto' | 'numero' | 'fecha' | 'naturaleza';

/** Columnas que se pueden mostrar, filtrar y ordenar (nombre en la API → expresión SQL fija). */
export const CAMPOS_TERCERO = {
  id: { sql: 's.rowid', tipo: 'numero' },
  documento: { sql: 's.siren', tipo: 'texto' },
  nombre: { sql: 's.nom', tipo: 'texto' },
  alias: { sql: 's.name_alias', tipo: 'texto' },
  correo: { sql: 's.email', tipo: 'texto' },
  direccion: { sql: 's.address', tipo: 'texto' },
  telefono: { sql: 's.phone', tipo: 'texto' },
  ciudad: { sql: 'COALESCE(ciudad.ciudad, s.town)', tipo: 'texto' },
  departamento: { sql: 'state.nom', tipo: 'texto' },
  region: { sql: 'region.nom', tipo: 'texto' },
  pais: { sql: 'country.code_iso', tipo: 'texto' },
  tipoTercero: { sql: 'typent.libelle', tipo: 'texto' },
  url: { sql: 's.url', tipo: 'texto' },
  codigoCliente: { sql: 's.code_client', tipo: 'texto' },
  codigoProveedor: { sql: 's.code_fournisseur', tipo: 'texto' },
  fechaCreacion: { sql: 's.datec', tipo: 'fecha' },
  estado: { sql: 's.status', tipo: 'numero' },
  naturaleza: { sql: '', tipo: 'naturaleza' },
} as const satisfies Record<string, { sql: string; tipo: TipoCampo }>;

export type CampoTercero = keyof typeof CAMPOS_TERCERO;
export const OPERADORES = [
  'contiene',
  'empiezaCon',
  'terminaCon',
  'igual',
  'distinto',
  'mayor',
  'mayorIgual',
  'menor',
  'menorIgual',
] as const;
export type Operador = (typeof OPERADORES)[number];
/** Valores del filtro de naturaleza. */
export const NATURALEZAS = ['cliente', 'prospecto', 'proveedor'] as const;

export interface FiltroTerceros {
  campo: CampoTercero;
  operador: Operador;
  /** Uno o más valores: se cumple si alguno cumple (OR). */
  valores: Array<string | number>;
}

export interface ConsultaTerceros {
  desde: number;
  cantidad: number;
  orden: { campo: Exclude<CampoTercero, 'naturaleza'>; descendente: boolean } | null;
  /** Se cumplen todos (AND). */
  filtros: FiltroTerceros[];
}

export interface TerceroFila {
  id: number;
  documento: string | null;
  nombre: string;
  alias: string | null;
  correo: string | null;
  direccion: string | null;
  telefono: string | null;
  ciudad: string | null;
  departamento: string | null;
  region: string | null;
  pais: string | null;
  tipoTercero: string | null;
  url: string | null;
  codigoCliente: string | null;
  codigoProveedor: string | null;
  fechaCreacion: string | null;
  estado: number;
  naturaleza: string;
}

const NATURALEZA_SQL = sql`CASE
  WHEN s.client IN (1, 3) AND s.fournisseur = 1 THEN 'Cliente / Proveedor'
  WHEN s.client IN (1, 3) THEN 'Cliente'
  WHEN s.fournisseur = 1 THEN 'Proveedor'
  WHEN s.client = 2 THEN 'Prospecto'
  ELSE 'N/A' END`;

const DESDE_TABLAS = sql`
  FROM llx_societe s
  LEFT JOIN llx_c_country country ON country.rowid = s.fk_pays
  LEFT JOIN llx_c_ciudades_fe ciudad ON country.code = 'CO' AND ciudad.rowid = s.town
  LEFT JOIN llx_c_typent typent ON typent.id = s.fk_typent
  LEFT JOIN llx_c_departements state ON state.rowid = s.fk_departement
  LEFT JOIN llx_c_regions region ON region.code_region = state.fk_region`;

/** Texto para LIKE: `%`, `_` y `\` del usuario son literales. */
const literalLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Una condición sobre un valor; null si el operador no aplica al tipo. */
function condicion(campo: CampoTercero, operador: Operador, valor: string | number): SQL | null {
  const def = CAMPOS_TERCERO[campo];
  if (def.tipo === 'naturaleza') {
    if (operador !== 'igual') return null;
    if (valor === 'cliente') return sql`s.client IN (1, 3)`;
    if (valor === 'prospecto') return sql`s.client IN (2, 3)`;
    if (valor === 'proveedor') return sql`s.fournisseur = 1`;
    return null;
  }
  const col = sql.raw(def.sql);
  if (def.tipo === 'fecha') {
    // Rango sobre la columna (usa índice): "igual a 2026-11-30" = todo ese día, en hora local.
    const dia = String(valor);
    const siguiente = sql`DATE_ADD(CAST(${dia} AS DATE), INTERVAL 1 DAY)`;
    const inicio = sql`CAST(${dia} AS DATE)`;
    switch (operador) {
      case 'igual':
        return sql`(${col} >= ${inicio} AND ${col} < ${siguiente})`;
      case 'distinto':
        return sql`(${col} < ${inicio} OR ${col} >= ${siguiente})`;
      case 'mayor':
        return sql`${col} >= ${siguiente}`;
      case 'mayorIgual':
        return sql`${col} >= ${inicio}`;
      case 'menor':
        return sql`${col} < ${inicio}`;
      case 'menorIgual':
        return sql`${col} < ${siguiente}`;
      default:
        return null;
    }
  }
  if (def.tipo === 'numero') {
    const n = Number(valor);
    switch (operador) {
      case 'igual':
        return sql`${col} = ${n}`;
      case 'distinto':
        return sql`${col} <> ${n}`;
      case 'mayor':
        return sql`${col} > ${n}`;
      case 'mayorIgual':
        return sql`${col} >= ${n}`;
      case 'menor':
        return sql`${col} < ${n}`;
      case 'menorIgual':
        return sql`${col} <= ${n}`;
      default:
        return null;
    }
  }
  const t = String(valor);
  switch (operador) {
    case 'contiene':
      return sql`${col} LIKE ${`%${literalLike(t)}%`}`;
    case 'empiezaCon':
      return sql`${col} LIKE ${`${literalLike(t)}%`}`;
    case 'terminaCon':
      return sql`${col} LIKE ${`%${literalLike(t)}`}`;
    case 'igual':
      return sql`${col} = ${t}`;
    case 'distinto':
      return sql`(${col} <> ${t} OR ${col} IS NULL)`;
    case 'mayor':
      return sql`${col} > ${t}`;
    case 'mayorIgual':
      return sql`${col} >= ${t}`;
    case 'menor':
      return sql`${col} < ${t}`;
    case 'menorIgual':
      return sql`${col} <= ${t}`;
    default:
      return null;
  }
}

/** WHERE de los filtros: valores de un filtro con OR, filtros entre sí con AND. */
export function condicionesTerceros(filtros: FiltroTerceros[]): SQL {
  const partes: SQL[] = [];
  for (const f of filtros) {
    const opciones = f.valores
      .map((v) => condicion(f.campo, f.operador, v))
      .filter((c): c is SQL => c !== null);
    if (opciones.length > 0) partes.push(sql`(${sql.join(opciones, sql` OR `)})`);
  }
  return partes.length === 0 ? sql`1 = 1` : sql.join(partes, sql` AND `);
}

@Injectable()
export class ListadoTercerosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async consultar(c: ConsultaTerceros): Promise<{ filas: TerceroFila[]; total: number }> {
    const where = condicionesTerceros(c.filtros);
    const orden = c.orden
      ? sql`${sql.raw(CAMPOS_TERCERO[c.orden.campo].sql)} ${sql.raw(c.orden.descendente ? 'DESC' : 'ASC')}, s.rowid DESC`
      : sql`s.tms DESC, s.rowid DESC`;
    const [conteo, datos] = await Promise.all([
      this.db.execute(sql`SELECT COUNT(*) AS total ${DESDE_TABLAS} WHERE ${where}`),
      this.db.execute(sql`
        SELECT s.rowid AS id, s.siren AS documento, s.nom AS nombre, s.name_alias AS alias,
               s.email AS correo, s.address AS direccion, s.phone AS telefono,
               COALESCE(ciudad.ciudad, s.town) AS ciudad,
               state.nom AS departamento, region.nom AS region, country.code_iso AS pais,
               typent.libelle AS tipoTercero, s.url AS url, s.code_client AS codigoCliente,
               s.code_fournisseur AS codigoProveedor,
               DATE_FORMAT(s.datec, '%Y-%m-%d %H:%i:%s') AS fechaCreacion, s.status AS estado,
               ${NATURALEZA_SQL} AS naturaleza
        ${DESDE_TABLAS}
        WHERE ${where}
        ORDER BY ${orden}
        LIMIT ${c.cantidad} OFFSET ${c.desde}`),
    ]);
    const total = Number((conteo[0] as unknown as Array<{ total: unknown }>)[0]?.total ?? 0);
    const filas = (datos[0] as unknown as Array<Record<string, unknown>>).map((f) => ({
      ...(f as unknown as TerceroFila),
      id: Number(f.id),
      estado: Number(f.estado ?? 0),
    }));
    return { filas, total };
  }
}
