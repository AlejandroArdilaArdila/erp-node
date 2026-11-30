import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  CAMPOS_TERCERO,
  type CampoTercero,
  ListadoTercerosRepositorio,
  NATURALEZAS,
  OPERADORES,
  type TerceroFila,
} from './listado-terceros.repositorio.js';

/** Máximo de filas por página (la grilla ofrece 50, 100, 200 y 500, como la de Dolibarr). */
export const MAX_FILAS = 500;

const campos = Object.keys(CAMPOS_TERCERO) as [CampoTercero, ...CampoTercero[]];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const esquema = z
  .object({
    desde: z.number().int().min(0).default(0),
    cantidad: z.number().int().min(1).max(MAX_FILAS).default(50),
    orden: z
      .object({
        campo: z
          .enum(campos)
          .refine((c) => c !== 'naturaleza', 'No se puede ordenar por naturaleza'),
        descendente: z.boolean().default(false),
      })
      .nullable()
      .default(null),
    filtros: z
      .array(
        z
          .object({
            campo: z.enum(campos),
            operador: z.enum(OPERADORES),
            valores: z
              .array(z.union([z.string().max(200), z.number()]))
              .min(1)
              .max(50),
          })
          .superRefine((f, ctx) => {
            const tipo = CAMPOS_TERCERO[f.campo].tipo;
            const malo = f.valores.some((v) =>
              tipo === 'fecha'
                ? typeof v !== 'string' || !FECHA.test(v)
                : tipo === 'numero'
                  ? !Number.isFinite(Number(v))
                  : tipo === 'naturaleza'
                    ? !(NATURALEZAS as readonly unknown[]).includes(v)
                    : false,
            );
            if (malo) ctx.addIssue({ code: 'custom', message: `Valor inválido para ${f.campo}` });
          }),
      )
      .max(30)
      .default([]),
  })
  .strict();

/** Listado de terceros para la grilla de la aplicación web (paginado, filtrado y ordenado). */
@Injectable()
export class ListadoTercerosService {
  constructor(private readonly repositorio: ListadoTercerosRepositorio) {}

  async consultar(entrada: unknown): Promise<{ filas: TerceroFila[]; total: number }> {
    const r = esquema.safeParse(entrada ?? {});
    if (!r.success) {
      const p = r.error.issues[0];
      throw new BadRequestException({
        error: `Consulta inválida${p ? ` (${p.path.join('.') || 'cuerpo'}: ${p.message})` : ''}.`,
      });
    }
    return this.repositorio.consultar(r.data);
  }
}
