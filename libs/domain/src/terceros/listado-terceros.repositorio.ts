import { Inject, Injectable } from '@nestjs/common';
import { soloTercerosDelComercial } from './acceso-terceros.repositorio.js';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  type FiltroGrilla,
  LEGACY_DB,
  type LegacyDb,
  OPERADORES_GRILLA,
  type OperadorGrilla,
  ordenGrilla,
} from '@erp/database';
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
  naturaleza: {
    sql: '',
    tipo: 'lista',
    valores: ['cliente', 'prospecto', 'proveedor'],
    ordenable: false,
    condicion: (v: string) =>
      v === 'cliente'
        ? sql`s.client IN (1, 3)`
        : v === 'prospecto'
          ? sql`s.client IN (2, 3)`
          : sql`s.fournisseur = 1`,
  },
} satisfies Record<string, CampoGrilla>;

export type CampoTercero = keyof typeof CAMPOS_TERCERO;
export const OPERADORES = OPERADORES_GRILLA;
export type Operador = OperadorGrilla;
/** Valores del filtro de naturaleza. */
export const NATURALEZAS = ['cliente', 'prospecto', 'proveedor'] as const;

export type FiltroTerceros = FiltroGrilla<CampoTercero>;
export type ConsultaTerceros = ConsultaGrilla<CampoTercero>;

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

/** Qué terceros ve quien consulta: su empresa y, sin `societe.client.voir`, sus terceros. */
export interface AlcanceTerceros {
  entidad: number;
  /** null: todos; si no, solo los terceros de los que ese usuario es comercial. */
  comercial: number | null;
}

/** WHERE de los filtros: valores de un filtro con OR, filtros entre sí con AND. */
export function condicionesTerceros(filtros: FiltroTerceros[]): SQL {
  return condicionesGrilla(CAMPOS_TERCERO, filtros);
}

@Injectable()
export class ListadoTercerosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * Como societe/list.php: solo la empresa del usuario y, sin `societe.client.voir`, los terceros
   * de los que es comercial (la primera versión de este listado no filtraba ninguna de las dos).
   */
  async consultar(
    c: ConsultaTerceros,
    alcance: AlcanceTerceros,
  ): Promise<{ filas: TerceroFila[]; total: number }> {
    const comercial =
      alcance.comercial === null
        ? sql``
        : sql` AND ${soloTercerosDelComercial('s.rowid', alcance.comercial)}`;
    const where = sql`s.entity IN (0, ${alcance.entidad})${comercial} AND ${condicionesTerceros(c.filtros)}`;
    const orden = ordenGrilla(
      CAMPOS_TERCERO,
      c.orden,
      sql`s.tms DESC, s.rowid DESC`,
      's.rowid DESC',
    );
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
