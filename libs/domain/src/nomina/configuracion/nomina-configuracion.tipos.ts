import type { CambioAuditoria } from './auditoria-nomina.js';

/**
 * Tipos de la configuración de nómina (empleados, roles, seguridad social, conceptos y auditoría).
 */

export interface EmpleadoNomina {
  id: number;
  nombres: string;
  apellidos: string;
  nombre: string;
  login: string;
  email: string | null;
  estado: number;
  genero: string | null;
  /** Archivo de la foto del perfil (documents/users/<id>/), o null. */
  foto: string | null;
  cedula: string | null;
  /** Cuenta de la empresa desde la que se le paga (llx_bank_account; texto, columna fk_bank). */
  idCuentaEmpresa: string | null;
  cuentaEmpresa: string;
}

export interface RolNomina {
  id: number;
  codigo: string;
  descripcion: string;
}

/** Cuentas de una fila (entidad o concepto) para un rol. */
export interface CuentasRol {
  idConfiguracion: number | null;
  idRol: number;
  rol: string;
  rolDescripcion: string;
  cuentaDebito: string | null;
  cuentaCredito: string | null;
  nombreDebito: string | null;
  nombreCredito: string | null;
  /** Solo conceptos: cuentas al 100 %. */
  cuentaDebito100?: string | null;
  cuentaCredito100?: string | null;
  nombreDebito100?: string | null;
  nombreCredito100?: string | null;
}

export interface EntidadSeguridadSocial {
  id: number;
  code: string;
  descripcion: string;
  /** Id del tercero (columna valor), como texto; null si no tiene. */
  idTercero: string | null;
  tercero: string;
  cuentasPorRol: Record<string, CuentasRol>;
}

export interface ConceptoNomina {
  id: number;
  codigo: string;
  concepto: string;
  naturaleza: string | null;
  cuentasPorRol: Record<string, CuentasRol>;
}

export interface BonoAsignado {
  id: number;
  idConcepto: number;
  concepto: string;
  /** Texto decimal. */
  valor: string;
  desde: string | null;
  hasta: string | null;
}

export interface DeduccionAsignada {
  /** 0 = deducción global sin asignación propia. */
  idAsignacion: number;
  idConcepto: number;
  concepto: string;
  valor: string;
  desde: string | null;
  hasta: string | null;
  /** Motivo por el que no se edita ni se quita ('' si se puede). */
  bloqueo: string;
}

/** Una columna de cuenta que se cambia (nombre real de la columna). */
export type ColumnaCuenta =
  'cuenta_debito' | 'cuenta_credito' | 'cuenta_debito_100' | 'cuenta_credito_100';

/** Auditoría global de integros: el registro de una foto con cambios. */
export interface RegistroAuditoria {
  modulo: string;
  card: string;
  elementtype: string;
  idElemento: number;
  idUsuario: number;
  ahora: string;
  cambios: CambioAuditoria[];
}
