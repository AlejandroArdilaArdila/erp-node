import { Decimal } from '@erp/shared';
import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { nombreMes } from './pagos-entidades.js';

/** Esquemas y lectura de las peticiones de pago a entidades, y textos de error. */

export const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export const UMBRAL = Decimal.desdeTexto('0.005');

export const CERO = Decimal.CERO;

export const ENTIDAD = 1;

/** Origen para el registro de periodos cerrados. */
export const ORIGEN = 'nomina-pagos-entidades';

export const MENSAJE_PERIODO_CERRADO =
  'El cierre está contabilizado en un periodo cerrado: no se puede anular desde Nómina. Pida reabrir el periodo o registre el ajuste con una nota contable.';

/** Número del cuerpo como lo leía PHP ((float) / (int)): texto o número; lo demás, 0. */
export const numero = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined ? '' : String(v).trim().replace(',', '.')));

export const textoLibre = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined ? '' : String(v)));

export const esquema = z.object({
  anio: numero,
  mes: numero,
  idTercero: numero,
  /** Vacío o ausente: todo lo pendiente. */
  valor: numero,
  fecha: z.string().optional().default(''),
  metodosPago: z
    .array(z.object({ idCuenta: numero, valor: numero }))
    .max(10)
    .optional()
    .default([]),
  /** Concepto del excedente, mes de la corrección (AAAA-MM) y cuentas elegidas por concepto. */
  concepto: textoLibre,
  mesCorreccion: textoLibre,
  cuentas: z.record(z.string(), textoLibre).optional().default({}),
});

export const esquemaCierre = z.object({
  anio: numero,
  mes: numero,
  idTercero: numero,
  fecha: z.string().optional().default(''),
  observacion: textoLibre,
  cuenta: textoLibre,
});

export const aDecimal = (v: string): Decimal =>
  /^-?\d+(\.\d+)?$/.test(v) ? Decimal.desdeTexto(v) : Decimal.CERO;

export const aEntero = (v: string): number => (/^-?\d+/.test(v) ? Number.parseInt(v, 10) : 0);

export const fechaValida = (f: string): boolean => {
  if (!FECHA.test(f)) return false;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};

export const inicioDeMes = (anio: number, mes: number) =>
  `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-01`;

/** Concepto del excedente como lo limpia el PHP: solo letras y _, en mayúscula. */
export const limpiarConcepto = (c: string) => c.replace(/[^A-Za-z_]/g, '').toUpperCase();

/** Cuenta elegida como la limpia el PHP. */
export const limpiarCuenta = (c: string) => c.replace(/[^0-9A-Za-z.-]/g, '');

export const sinPuntoFinal = (n: string) => n.replace(/[. ]+$/, '');

export const mesLabel = (anio: number, mes: number) => {
  const n = nombreMes(mes);
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${anio}`;
};

/** Mensaje de un error HTTP de los servicios de egresos y notas. */
export function motivo(err: unknown): string | null {
  if (!(err instanceof HttpException)) return null;
  const r = err.getResponse() as { error?: string; message?: string } | string;
  return typeof r === 'string' ? r : (r.error ?? r.message ?? err.message);
}
