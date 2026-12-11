import { PREFIJO_LEGADO, type CampoGrilla } from '@erp/database';
import { sql } from 'drizzle-orm';
import type { EstadoPago } from './vacaciones.js';

/**
 * Piezas de SQL que comparten los repositorios de vacaciones: columnas de las grillas y estado del
 * pago (solo los `*.repositorio.ts` las usan).
 */

export const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

export type Fila = Record<string, unknown>;

/** Tercero de una entidad de seguridad social (columna valor, texto): (int) del PHP o null. */
export const socDe = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number.parseInt(typeof v === 'string' ? v : '', 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// ── Campos de las grillas (filtro y orden con SQL fijo) ─────────────────────────────────────────
/**
 * Grilla de empleados (listVacaciones). Corrige Dolibarr: los días causados, tomados y
 * disponibles ya no se filtran ni ordenan en SQL: salen de `saldoVacaciones` (días 360 menos
 * novedades), que no tiene equivalente SQL; el PHP los filtraba con días calendario.
 */
export const CAMPOS_EMPLEADOS = {
  fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  u_rowid: { sql: 'u.rowid', tipo: 'numero' },
  ue_cedula: { sql: 'ue.cedula', tipo: 'texto' },
  u_salary: { sql: 'u.salary', tipo: 'numero' },
  sinceDate: { sql: 'ue.fechaingreso', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoEmpleados = keyof typeof CAMPOS_EMPLEADOS;

const DIAS_PERIODO = '(DATEDIFF(v.vuelve_vacaciones, v.inicia_vacaciones) + 1)';

/** Expresión SQL del estado de pago (sqlEstadoPago); alias v (vacaciones) y ce (egreso). */
export function sqlEstadoPago(conEgresos: boolean, conPagos: boolean): string {
  const p = PREFIJO_LEGADO;
  const anticipo = conEgresos
    ? "WHEN v.fk_egreso > 0 AND COALESCE(ce.estado, 0) = 10 THEN 'anticipo'"
    : '';
  const nomina = conPagos
    ? `WHEN EXISTS (SELECT 1 FROM ${p}nomina_vacaciones_pagos pn
         INNER JOIN ${p}nomina_liquidador nl ON nl.rowid = pn.fk_nomina_liquidador
         INNER JOIN ${p}liquidaciones_totales lt ON lt.rowid = nl.fk_liquidaciones_totales
         WHERE pn.fk_vacacion = v.rowid AND pn.origen = 'nomina' AND pn.estado = 1
           AND lt.status = 2) THEN 'nomina'`
    : '';
  return anticipo || nomina ? `(CASE ${anticipo} ${nomina} ELSE 'pendiente' END)` : "'pendiente'";
}

/** Campos de las grillas de registros de vacaciones (camposVacacion + camposHistorico). */
export function camposVacaciones(conEgresos: boolean, conPagos: boolean) {
  const estado = sqlEstadoPago(conEgresos, conPagos);
  return {
    fullname: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
    u_rowid: { sql: 'u.rowid', tipo: 'numero' },
    cedula: { sql: 'ue.cedula', tipo: 'texto' },
    vac_ref: { sql: "CONCAT('VAC-', LPAD(v.rowid, 5, '0'))", tipo: 'texto' },
    inicia_vacaciones: { sql: 'v.inicia_vacaciones', tipo: 'fecha' },
    vuelve_vacaciones: { sql: 'v.vuelve_vacaciones', tipo: 'fecha' },
    dias_vacaciones: { sql: 'v.dias_vacaciones', tipo: 'numero' },
    dias_anteriores: { sql: 'COALESCE(v.dias_anteriores, 0)', tipo: 'numero' },
    total_descansado: { sql: DIAS_PERIODO, tipo: 'numero' },
    festivos_domingos: { sql: `GREATEST(0, ${DIAS_PERIODO} - v.dias_vacaciones)`, tipo: 'numero' },
    valor_vacaciones: { sql: 'v.valor_vacaciones', tipo: 'numero' },
    ref_egreso: { sql: conEgresos ? 'ce.ref' : 'NULL', tipo: 'texto' },
    estado_pago: {
      sql: estado,
      tipo: 'lista',
      valores: ['Pagada por anticipo', 'Pagada en nómina', 'Pendiente'],
      condicion: (v: string) => {
        const clave: EstadoPago =
          v === 'Pagada por anticipo'
            ? 'anticipo'
            : v === 'Pagada en nómina'
              ? 'nomina'
              : 'pendiente';
        return sql`${sql.raw(estado)} = ${clave}`;
      },
    },
    trabajadas: {
      sql: "(CASE WHEN COALESCE(v.vacaciones_trabajadas, 0) = 1 THEN 'Sí' ELSE 'No' END)",
      tipo: 'lista',
      valores: ['Sí', 'No'],
      condicion: (v: string) =>
        v === 'Sí'
          ? sql`COALESCE(v.vacaciones_trabajadas, 0) = 1`
          : sql`COALESCE(v.vacaciones_trabajadas, 0) <> 1`,
    },
  } satisfies Record<string, CampoGrilla>;
}

export type CamposVacaciones = ReturnType<typeof camposVacaciones>;

export type CampoVacaciones = keyof CamposVacaciones;
