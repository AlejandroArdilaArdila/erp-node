/** Tipos compartidos de turnos rotativos: catálogo, asignaciones, período y novedades que pintan. */
/** Columnas de origen de una novedad que pinta Turnos. */
export type ColumnaNovedad = 'fk_vacacion' | 'fk_incapacidad' | 'fk_licencia' | 'fk_inasistencia';

/**
 * Novedades que pintan Turnos (NominaTurnos::NOVEDADES): tabla, fechas, código y si la fecha de
 * fin es el día de regreso (exclusiva). Vacaciones guardan el último día (inclusiva).
 */
export const NOVEDADES: Record<
  ColumnaNovedad,
  { tabla: string; inicio: string; fin: string; codigo: string; finExclusivo: boolean }
> = {
  fk_vacacion: {
    tabla: 'vacaciones',
    inicio: 'inicia_vacaciones',
    fin: 'vuelve_vacaciones',
    codigo: 'V',
    finExclusivo: false,
  },
  fk_incapacidad: {
    tabla: 'incapacidades',
    inicio: 'fechaInicio',
    fin: 'fechaFin',
    codigo: 'I',
    finExclusivo: true,
  },
  fk_licencia: {
    tabla: 'licencias',
    inicio: 'fecha_ida',
    fin: 'fecha_vuelta',
    codigo: 'L',
    finExclusivo: true,
  },
  fk_inasistencia: {
    tabla: 'inasistencias',
    inicio: 'fecha_inicio',
    fin: 'fecha_fin',
    codigo: 'X',
    finExclusivo: true,
  },
};

export const COLUMNAS_NOVEDAD = Object.keys(NOVEDADES) as ColumnaNovedad[];

export interface Rol {
  id: number;
  codigo: string;
  descripcion: string;
}

export interface Concepto {
  id: number;
  fkRol: number | null;
  codigo: string;
  horas: string;
  horaInicio: string | null;
  horaFin: string | null;
  aplicaAlmuerzo: boolean;
  horaInicioAlmuerzo: string | null;
  duracionAlmuerzoMin: number | null;
  aplicaBreak: boolean;
  horaInicioBreak: string | null;
  duracionBreakMin: number | null;
  esLaborable: boolean;
  descripcion: string;
  color: string;
  activo: boolean;
}

export type DatosConcepto = Omit<Concepto, 'id' | 'activo' | 'fkRol'>;

export interface Empleado {
  id: number;
  nombres: string;
  apellidos: string;
  cedula: string | null;
  rol: number | null;
  rolDescripcion: string | null;
}

export interface Asignacion {
  id: number;
  idUsuario: number;
  fecha: string;
  idTipo: number;
  codigo: string;
  color: string;
  horas: string;
  horaInicio: string | null;
  horaFin: string | null;
  horasManual: string | null;
  manualInicio: string | null;
  manualFin: string | null;
  esLaborable: boolean;
  descripcion: string;
  origen: Record<ColumnaNovedad, number | null>;
  comentarioFichaje: string | null;
  fichado: boolean;
  confirmadoSinFichaje: boolean;
}

export interface Periodo {
  id: number;
  inicio: string;
  fin: string;
  vinculado: boolean;
}

export interface RangoNovedad {
  idUsuario: number;
  inicio: string;
  fin: string;
  id: number;
}

export interface Marca {
  idUsuario: number;
  tipo: number;
  fechaHora: string;
  origen: string | null;
  observaciones: string | null;
}

export interface EntradaLog {
  idAsignacion: number;
  idUsuario: number;
  fecha: string;
  accion: 1 | 2 | 3;
  anterior: string | null;
  nuevo: string | null;
  idActor: number;
  ahora: string;
}
