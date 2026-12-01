import { BadRequestException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';

/**
 * Consultas de las grillas de la aplicación web (listado paginado, filtrado y ordenado en el
 * servidor), comunes a todos los listados (terceros, productos…). Cada listado declara sus campos
 * con una expresión SQL FIJA: el usuario elige campo, operador y valores, nunca SQL.
 *  - valores de un filtro se unen con OR, filtros entre sí con AND;
 *  - texto: `%`, `_` y `\` del usuario son literales;
 *  - fechas: rangos sobre la columna (usan índice), "igual a un día" = todo ese día.
 */
export const OPERADORES_GRILLA = [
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
export type OperadorGrilla = (typeof OPERADORES_GRILLA)[number];

/** Campo de una grilla: su expresión SQL fija y su tipo. */
export type CampoGrilla =
  | { sql: string; tipo: 'texto' | 'numero' | 'fecha'; ordenable?: boolean }
  | {
      sql: string;
      tipo: 'lista';
      /** Valores permitidos (filtro de lista). */
      valores: readonly string[];
      /** Condición propia por valor (p. ej. naturaleza de un tercero); por defecto `col = valor`. */
      condicion?: (valor: string) => SQL;
      ordenable?: boolean;
    };

export type CamposGrilla = Record<string, CampoGrilla>;

export interface FiltroGrilla<C extends string = string> {
  campo: C;
  operador: OperadorGrilla;
  /** Uno o más valores: se cumple si alguno cumple (OR). */
  valores: Array<string | number>;
}

export interface ConsultaGrilla<C extends string = string> {
  desde: number;
  cantidad: number;
  orden: { campo: C; descendente: boolean } | null;
  /** Se cumplen todos (AND). */
  filtros: Array<FiltroGrilla<C>>;
}

/** Máximo de filas por página (la grilla ofrece hasta 500, como la de Dolibarr). */
export const MAX_FILAS_GRILLA = 500;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Texto para LIKE: `%`, `_` y `\` del usuario son literales. */
export const literalLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Valida la consulta que envía la grilla para esos campos (400 con el motivo si no sirve). */
export function validarConsulta<C extends string>(
  campos: Record<C, CampoGrilla>,
  entrada: unknown,
): ConsultaGrilla<C> {
  const nombres = Object.keys(campos) as [C, ...C[]];
  const esquema = z
    .object({
      desde: z.number().int().min(0).default(0),
      cantidad: z.number().int().min(1).max(MAX_FILAS_GRILLA).default(50),
      orden: z
        .object({
          campo: z
            .enum(nombres)
            .refine((c) => campos[c].ordenable !== false, 'No se puede ordenar por esa columna'),
          descendente: z.boolean().default(false),
        })
        .nullable()
        .default(null),
      filtros: z
        .array(
          z
            .object({
              campo: z.enum(nombres),
              operador: z.enum(OPERADORES_GRILLA),
              valores: z
                .array(z.union([z.string().max(200), z.number()]))
                .min(1)
                .max(50),
            })
            .superRefine((f, ctx) => {
              const def = campos[f.campo];
              const malo = f.valores.some((v) =>
                def.tipo === 'fecha'
                  ? typeof v !== 'string' || !FECHA.test(v)
                  : def.tipo === 'numero'
                    ? !Number.isFinite(Number(v))
                    : def.tipo === 'lista'
                      ? !def.valores.includes(String(v)) || f.operador !== 'igual'
                      : false,
              );
              if (malo) ctx.addIssue({ code: 'custom', message: `Valor inválido para ${f.campo}` });
            }),
        )
        .max(30)
        .default([]),
    })
    .strict();
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: `Consulta inválida${p ? ` (${p.path.join('.') || 'cuerpo'}: ${p.message})` : ''}.`,
    });
  }
  return r.data;
}

/** Una condición sobre un valor; null si el operador no aplica al tipo. */
function condicion(def: CampoGrilla, operador: OperadorGrilla, valor: string | number): SQL | null {
  const col = sql.raw(def.sql);
  if (def.tipo === 'lista') {
    if (operador !== 'igual') return null;
    return def.condicion ? def.condicion(String(valor)) : sql`${col} = ${String(valor)}`;
  }
  if (def.tipo === 'fecha') {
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
export function condicionesGrilla<C extends string>(
  campos: Record<C, CampoGrilla>,
  filtros: Array<FiltroGrilla<C>>,
): SQL {
  const partes: SQL[] = [];
  for (const f of filtros) {
    const opciones = f.valores
      .map((v) => condicion(campos[f.campo], f.operador, v))
      .filter((c): c is SQL => c !== null);
    if (opciones.length > 0) partes.push(sql`(${sql.join(opciones, sql` OR `)})`);
  }
  return partes.length === 0 ? sql`1 = 1` : sql.join(partes, sql` AND `);
}

/** ORDER BY de la consulta (o el predeterminado), con un desempate estable. */
export function ordenGrilla<C extends string>(
  campos: Record<C, CampoGrilla>,
  orden: ConsultaGrilla<C>['orden'],
  predeterminado: SQL,
  desempate: string,
): SQL {
  if (!orden) return predeterminado;
  return sql`${sql.raw(campos[orden.campo].sql)} ${sql.raw(orden.descendente ? 'DESC' : 'ASC')}, ${sql.raw(desempate)}`;
}
