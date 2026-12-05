import { PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';

const P = PREFIJO_LEGADO;
const lista = (valores: number[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

/**
 * Tipo de cliente de los informes de ventas mensuales y comparativo (extrafields asociado y
 * accionista del tercero).
 *
 * Corrige Dolibarr: VentasGeneralesClientesApi pegaba el texto recibido como nombre de columna
 * (`se.{tipo_cliente} = 1`, inyección SQL); aquí solo se aceptan los tres valores de la pantalla.
 */
export const TIPOS_CLIENTE = ['asociado', 'accionista', 'asociado_accionista'] as const;
export const esquemaTipoCliente = z.enum(TIPOS_CLIENTE).nullable().default(null);
export type TipoCliente = (typeof TIPOS_CLIENTE)[number];

/**
 * Solo los terceros de ese tipo (EXISTS sobre societe_extrafields: no exige que el tercero tenga
 * fila de extrafields cuando no se filtra por tipo).
 */
export function condicionTipoCliente(tipo: TipoCliente | null, soc = 'f.fk_soc'): SQL {
  if (!tipo) return sql``;
  const marcas =
    tipo === 'asociado'
      ? 'setc.asociado = 1'
      : tipo === 'accionista'
        ? 'setc.accionista = 1'
        : 'setc.asociado = 1 AND setc.accionista = 1';
  return sql`AND EXISTS (SELECT 1 FROM ${sql.raw(`${P}societe_extrafields`)} setc
      WHERE setc.fk_object = ${sql.raw(soc)} AND ${sql.raw(marcas)})`;
}

/** Línea cuyo producto está en alguna de esas categorías de PRODUCTO. */
export const condicionCategoriasLinea = (categorias: number[], columna = 'fd.fk_product'): SQL =>
  categorias.length
    ? sql`AND EXISTS (SELECT 1 FROM ${sql.raw(`${P}categorie_product`)} cpl
          WHERE cpl.fk_product = ${sql.raw(columna)} AND cpl.fk_categorie IN (${lista(categorias)}))`
    : sql``;

/** Tercero en alguna de esas categorías de CLIENTE. */
export const condicionCategoriasCliente = (categorias: number[], soc = 's.rowid'): SQL =>
  categorias.length
    ? sql`AND EXISTS (SELECT 1 FROM ${sql.raw(`${P}categorie_societe`)} csc
          WHERE csc.fk_soc = ${sql.raw(soc)} AND csc.fk_categorie IN (${lista(categorias)}))`
    : sql``;

/** Categoría para los selectores del encabezado. */
export interface CategoriaInforme {
  id: number;
  label: string;
  color: string | null;
}
