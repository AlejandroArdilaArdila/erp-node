import { z } from 'zod';
import { FECHA, ids } from '../ventas/filtros-ventas.js';

/** Agrupaciones del informe "Utilidad real" (UtilidadfacturaApi::AGRUPACIONES). */
export const AGRUPACIONES_UTILIDAD = [
  'factura',
  'cliente',
  'producto',
  'categoria',
  'mes',
] as const;
export type AgrupacionUtilidad = (typeof AGRUPACIONES_UTILIDAD)[number];

/** Parámetros de "Utilidad real": periodo, cliente, agrupación y "solo facturas con costos". */
export const esquemaParametrosUtilidad = z
  .object({
    /** 'Y-m-d', ambos incluidos (fecha de la factura). */
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    /** Solo las facturas de este cliente. */
    tercero: z.number().int().positive().optional(),
    agrupacion: z.enum(AGRUPACIONES_UTILIDAD).default('factura'),
    /** Solo facturas con costos vinculados (llx_integros_factura_costo). */
    soloConCostos: z.boolean().default(false),
  })
  .strict()
  .refine((p) => p.fechaDesde <= p.fechaHasta, 'fechaDesde debe ser anterior o igual a fechaHasta');
export type ParametrosUtilidad = z.infer<typeof esquemaParametrosUtilidad>;

/** Parámetros de "Margen por producto": periodo, cliente, producto, categorías y tipo. */
export const esquemaParametrosMargen = z
  .object({
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    tercero: z.number().int().positive().optional(),
    producto: z.number().int().positive().optional(),
    /** El producto está en alguna de estas categorías. */
    categorias: ids,
    /** fk_product_type: 0 producto, 1 servicio. Vacío = todos. */
    tipos: z
      .array(z.union([z.literal(0), z.literal(1)]))
      .max(2)
      .default([]),
  })
  .strict()
  .refine((p) => p.fechaDesde <= p.fechaHasta, 'fechaDesde debe ser anterior o igual a fechaHasta');
export type ParametrosMargen = z.infer<typeof esquemaParametrosMargen>;

/** Agrupaciones de "Ingresos por cliente" ('' del original = clienteComercial). */
export const AGRUPACIONES_INGRESOS = ['clienteComercial', 'cliente', 'comercial'] as const;
export type AgrupacionIngresos = (typeof AGRUPACIONES_INGRESOS)[number];

/**
 * Parámetros de "Ingresos por cliente". Como el original, el periodo es opcional (sin él, toda la
 * historia), pero va completo: las dos fechas o ninguna.
 */
export const esquemaParametrosIngresos = z
  .object({
    fechaDesde: z.string().regex(FECHA).optional(),
    fechaHasta: z.string().regex(FECHA).optional(),
    agrupacion: z.enum(AGRUPACIONES_INGRESOS).default('clienteComercial'),
  })
  .strict()
  .refine(
    (p) => (p.fechaDesde === undefined) === (p.fechaHasta === undefined),
    'el periodo lleva las dos fechas o ninguna',
  )
  .refine(
    (p) => !p.fechaDesde || !p.fechaHasta || p.fechaDesde <= p.fechaHasta,
    'fechaDesde debe ser anterior o igual a fechaHasta',
  );
export type ParametrosIngresos = z.infer<typeof esquemaParametrosIngresos>;
