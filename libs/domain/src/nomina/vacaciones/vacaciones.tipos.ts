/** Tipos de las vacaciones: empleados, registros, pagos pendientes y anticipo. */
// ── Filas ───────────────────────────────────────────────────────────────────────────────────────
/** Empleado de la grilla de vacaciones. */
export interface EmpleadoVacacionesFila {
  id: number;
  nombre: string;
  genero: string | null;
  salario: string | null;
  fechaIngreso: string;
  cedula: string | null;
  semanaHabil: number;
  diaDescanso: number | null;
  esRotativo: boolean;
}

/** Empleado con lo necesario para programar sus vacaciones. */
export interface EmpleadoVacaciones {
  id: number;
  nombre: string;
  fechaIngreso: string | null;
  salario: string;
  semanaHabil: number | null;
  diaDescanso: number | null;
  esRotativo: boolean;
}

/** Vacación nueva (llx_vacaciones). */
export interface NuevaVacacion {
  idUsuario: number;
  idAutor: number;
  ahora: string;
  diasTrabajados: number;
  trabajadas: boolean;
  inicio: string;
  fin: string;
  dias: number;
  diasAnteriores: number;
  valor: string;
}

/** Registro de vacaciones como lo devuelven vacacionesUsuario / Historial. */
export interface RegistroVacacion {
  rowid: number;
  tms: string | null;
  fk_user_creat: number | null;
  fk_user_modif: number | null;
  fk_user: number;
  fecha: string | null;
  dias_trabajados: number;
  vacaciones_trabajadas: number;
  inicia_vacaciones: string | null;
  vuelve_vacaciones: string | null;
  dias_vacaciones: number;
  dias_anteriores: number;
  valor_vacaciones: string;
  fk_egreso: number;
  egreso_estado: number | null;
  support: string | null;
  u_rowid: number;
  firstname: string;
  lastname: string;
  fullname: string;
  gender: string | null;
  cedula: string | null;
  ref_egreso: string | null;
  id_egreso: number | null;
  estado_pago: string;
  trabajadas: string;
  semana_habil: number;
  dia_descanso: number | null;
  es_rotativo: boolean;
}

/** Vacación pendiente de pago (vacacionesPendientesEgreso). */
export interface PendientePagoFila {
  id: number;
  idUsuario: number;
  nombre: string;
  genero: string | null;
  inicio: string | null;
  fin: string | null;
  dias: number;
  valor: string;
  fkEgreso: number;
  semanaHabil: number;
}

/** Vacación para borrar o anticipar. */
export interface VacacionGuardada {
  id: number;
  idUsuario: number;
  inicio: string;
  fin: string;
  dias: number;
  valor: string;
  fkEgreso: number;
  egresoEstado: number | null;
}

/** Datos del empleado para el anticipo. */
export interface EmpleadoAnticipoFila {
  salario: string;
  tipoContrato: number | null;
  tipoContratoTexto: string;
  pensionado: boolean;
  pensionadoDescuentaSalud: boolean;
  rol: number | null;
  /** soc: tercero (societe) de la entidad (c_nomina_configuracion_seguridad_social.valor). */
  eps: { id: number | null; nombre: string | null; soc?: number | null };
  afp: { id: number | null; nombre: string | null; soc?: number | null };
  caja: { id: number | null; nombre: string | null; soc?: number | null };
  /** Centro de costos del empleado (fk_centro_costo). */
  centroCostos?: number | null;
}

/** Cuentas de un concepto o de una entidad de seguridad social en la contabilidad del rol. */
export interface CuentasContables {
  debito: string | null;
  credito: string | null;
}
