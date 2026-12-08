import { BadRequestException } from '@nestjs/common';
import { PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';

const P = PREFIJO_LEGADO;
export const FECHA = /^\d{4}-\d{2}-\d{2}$/;
export const ids = z.array(z.number().int().positive()).max(500).default([]);

/** Parámetros de los informes de ventas, aparte de la grilla (periodo y filtros del encabezado). */
export const esquemaParametrosVentas = z
  .object({
    /** 'Y-m-d', ambos incluidos. */
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    /** Usuario que validó la factura (vendedor). */
    usuarios: ids,
    /** Categorías de producto (el producto está en alguna). */
    categorias: ids,
    /** Centros de costo (solo si MAIN_INFO_COSTCENTER está activo). */
    centrosCosto: ids,
  })
  .strict()
  .refine((p) => p.fechaDesde <= p.fechaHasta, 'fechaDesde debe ser anterior o igual a fechaHasta');
export type ParametrosVentas = z.infer<typeof esquemaParametrosVentas>;

/** Parámetros de Ventas por cliente: periodo, cliente, categorías, caja y centros de costo. */
export const esquemaParametrosVentasCliente = z
  .object({
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    /** Solo este cliente (id del tercero). */
    tercero: z.number().int().positive().optional(),
    categorias: ids,
    centrosCosto: ids,
    /** Facturas de las cajas que abrió ese usuario en ese rango de fechas de apertura. */
    caja: z
      .object({
        usuario: z.number().int().positive(),
        fechaDesde: z.string().regex(FECHA),
        fechaHasta: z.string().regex(FECHA),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((p) => p.fechaDesde <= p.fechaHasta, 'fechaDesde debe ser anterior o igual a fechaHasta');
export type ParametrosVentasCliente = z.infer<typeof esquemaParametrosVentasCliente>;

/** Parámetros de Ventas de productos por mes: los de ventas, un producto y el modo de la rentabilidad. */
export const esquemaParametrosVentasMes = z
  .object({
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    usuarios: ids,
    categorias: ids,
    centrosCosto: ids,
    /** Solo este producto. */
    producto: z.number().int().positive().optional(),
    /** Cómo se filtra y ordena la columna rentabilidad: en % (fórmula de la empresa) o en pesos. */
    modoRentabilidad: z.enum(['pct', 'monto']).default('pct'),
  })
  .strict()
  .refine((p) => p.fechaDesde <= p.fechaHasta, 'fechaDesde debe ser anterior o igual a fechaHasta');
export type ParametrosVentasMes = z.infer<typeof esquemaParametrosVentasMes>;

/**
 * Separa el cuerpo de la petición en la consulta de la grilla y los `parametros` del informe,
 * validados con su esquema (400 con el motivo si no sirven).
 */
export function separarParametros<T>(
  entrada: unknown,
  esquema: z.ZodType<T> = esquemaParametrosVentas as unknown as z.ZodType<T>,
): { grilla: Record<string, unknown>; parametros: T } {
  const { parametros, ...grilla } = (
    entrada && typeof entrada === 'object' ? entrada : {}
  ) as Record<string, unknown>;
  const r = esquema.safeParse(parametros ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: `Parámetros inválidos${p ? ` (${p.path.join('.') || 'parametros'}: ${p.message})` : ''}.`,
    });
  }
  return { grilla, parametros: r.data };
}

const lista = (valores: number[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

/** Solo las facturas que validó alguno de esos usuarios. */
export const condicionUsuarios = (usuarios: number[], f = 'f'): SQL =>
  usuarios.length ? sql`AND ${sql.raw(f)}.fk_user_valid IN (${lista(usuarios)})` : sql``;

/** Producto en alguna de las categorías (EXISTS: no repite filas con varias categorías). */
export const condicionCategorias = (categorias: number[], p = 'p'): SQL =>
  categorias.length
    ? sql`AND EXISTS (SELECT 1 FROM ${sql.raw(`${P}categorie_product`)} cpf
          WHERE cpf.fk_product = ${sql.raw(p)}.rowid AND cpf.fk_categorie IN (${lista(categorias)}))`
    : sql``;

/**
 * Sin los productos excluidos de los informes (Informes › Configuración, getProductosExcluidosIds).
 * NOT EXISTS en lugar de la lista de ids del original: mismo resultado, una sola consulta.
 */
export const condicionExcluidos = (columna = 'fd.fk_product'): SQL =>
  sql`AND NOT EXISTS (SELECT 1 FROM ${sql.raw(`${P}informes_productos_servicios_excluidos`)} pex
      WHERE pex.fk_product = ${sql.raw(columna)})`;

/**
 * Facturas del centro de costo del almacén donde se movió la mercancía (sqlCondCentroCostoAlmacen):
 * el almacén del extrafield fk_almacen_venta (si existe la columna), los movimientos de stock de la
 * factura o los del pedido ligado. El centro de costo es el del almacén o, si no tiene, el del
 * padre. Vacío si los centros de costo no están activos o no se eligió ninguno.
 */
export function condicionCentroCosto(
  centros: number[],
  activo: boolean,
  conColumnaAlmacen: boolean,
  f = 'f',
): SQL {
  if (!activo || !centros.length) return sql``;
  const alias = sql.raw(f);
  const almacenes = sql`SELECT ecc.rowid FROM ${sql.raw(`${P}entrepot`)} ecc
      LEFT JOIN ${sql.raw(`${P}entrepot_extrafields`)} eecc ON eecc.fk_object = ecc.rowid
      LEFT JOIN ${sql.raw(`${P}entrepot_extrafields`)} epcc ON epcc.fk_object = ecc.fk_parent
      WHERE COALESCE(NULLIF(eecc.fk_centro_costos, 0), epcc.fk_centro_costos) IN (${lista(centros)})`;
  const porExtrafield = conColumnaAlmacen
    ? sql`${alias}.rowid IN (SELECT fecc.fk_object FROM ${sql.raw(`${P}facture_extrafields`)} fecc
        WHERE fecc.fk_almacen_venta IN (${almacenes})) OR `
    : sql``;
  return sql`AND (${porExtrafield}${alias}.rowid IN (SELECT smcc.fk_origin FROM ${sql.raw(`${P}stock_mouvement`)} smcc
      WHERE smcc.origintype = 'facture' AND smcc.fk_entrepot IN (${almacenes}))
    OR ${alias}.rowid IN (SELECT elcc.fk_target FROM ${sql.raw(`${P}element_element`)} elcc
      WHERE elcc.sourcetype = 'commande' AND elcc.targettype = 'facture'
      AND elcc.fk_source IN (SELECT smcc2.fk_origin FROM ${sql.raw(`${P}stock_mouvement`)} smcc2
        WHERE smcc2.origintype = 'commande' AND smcc2.fk_entrepot IN (${almacenes}))))`;
}
