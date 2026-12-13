import { PREFIJO_LEGADO, type CampoGrilla } from '@erp/database';
import { sql } from 'drizzle-orm';
import { COLUMNAS_CUENTA_PAGO } from '../perfil/cuenta-pago-empleado.repositorio.js';

/**
 * Piezas de SQL que comparten los repositorios de la configuración de nómina: columnas de las
 * grillas y conversión de valores (solo los `*.repositorio.ts` las usan).
 */

const P = PREFIJO_LEGADO;

export const t = (nombre: string) => sql.raw(`${P}${nombre}`);

export type Fila = Record<string, unknown>;

export const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;

export const nulo = (v: unknown): string | null =>
  v === null || v === undefined ? null : texto(v);

export const n = (v: unknown) => Number(v ?? 0);

/** Collation de la comparación de códigos de cuenta (como el PHP: las tablas no coinciden). */
export const CI = sql.raw('COLLATE utf8mb4_general_ci');

/** Entidades de seguridad social que se configuran (las demás filas son porcentajes y riesgos). */
export const CODIGOS_SEGURIDAD_SOCIAL = ['EPS', 'ARL', 'AFP', 'CAJA', 'CESANTIAS'] as const;

export const CAMPOS_EMPLEADOS = {
  nombre: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  cedula: { sql: 'ue.cedula', tipo: 'texto' },
  // Cuenta del empleado: la de RRHH y Banco (misma regla que CuentaPagoEmpleadoService).
  banco: { sql: COLUMNAS_CUENTA_PAGO.banco, tipo: 'texto' },
  tipoCuenta: { sql: COLUMNAS_CUENTA_PAGO.tipoCuenta, tipo: 'texto' },
  numeroCuenta: { sql: COLUMNAS_CUENTA_PAGO.numeroCuenta, tipo: 'texto' },
  // Cuenta de la empresa desde la que se le paga (llx_user_extrafields.fk_bank).
  cuentaEmpresa: {
    sql: "CONCAT(COALESCE(ba.label, ''), ' ', COALESCE(ba.bank, ''))",
    tipo: 'texto',
  },
} satisfies Record<string, CampoGrilla>;

export type CampoEmpleado = keyof typeof CAMPOS_EMPLEADOS;

export const CAMPOS_SEGURIDAD_SOCIAL = {
  code: { sql: 'ss.code', tipo: 'texto' },
  descripcion: { sql: 'ss.descripcion', tipo: 'texto' },
  tercero: { sql: 's.nom', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;

export type CampoSeguridadSocial = keyof typeof CAMPOS_SEGURIDAD_SOCIAL;

export const CAMPOS_CONCEPTOS = {
  codigo: { sql: 'c.codigo_concepto', tipo: 'texto' },
  concepto: { sql: 'c.label_interfaz', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;

export type CampoConcepto = keyof typeof CAMPOS_CONCEPTOS;
