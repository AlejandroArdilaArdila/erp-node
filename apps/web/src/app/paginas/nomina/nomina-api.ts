import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { descargarArchivo } from '../../nucleo/descargar-archivo';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Opción de una lista: id y texto. */
export interface Opcion {
  id: number;
  label: string;
}

// ---- Configuración: empleados, bonos y deducciones ----

export interface EmpleadoNomina {
  id: number;
  nombres: string;
  apellidos: string;
  nombre: string;
  login: string;
  email: string | null;
  estado: number;
  cedula: string | null;
  /** Cuenta de la empresa desde la que se le paga (texto: columna fk_bank). */
  idCuentaEmpresa: string | null;
  cuentaEmpresa: string;
  /** Cuenta a la que se le paga: la de RRHH y Banco (o el respaldo de la configuración anterior). */
  cuentaPago: CuentaPagoEmpleado;
}
export const ORDENABLES_EMPLEADOS = [
  'nombre',
  'cedula',
  'banco',
  'tipoCuenta',
  'numeroCuenta',
  'cuentaEmpresa',
];

export interface CuentaPagoEmpleado {
  origen: 'predeterminada' | 'unica' | 'clasico' | 'ninguna';
  sinCuentaRrhh: boolean;
  aviso: string | null;
  idCuenta: number | null;
  banco: string;
  idBancoAch: number | null;
  codigoBanco: string;
  tipoCuenta: 'S' | 'D' | null;
  tipoCuentaTexto: string;
  numero: string;
}

export interface CuentasEmpleadoNomina {
  cuentaPago: CuentaPagoEmpleado;
  cuentas: Array<{ id: number; etiqueta: string; predeterminada: boolean }>;
}

export interface PantallaEmpleados {
  filas: EmpleadoNomina[];
  total: number;
  /** Cuentas abiertas de la empresa, para elegir desde cuál se le paga. */
  cuentasEmpresa: Opcion[];
}

export interface Asignacion {
  /** Id de la asignación (0 = nueva). En deducciones llega como idAsignacion. */
  id: number;
  idConcepto: number;
  concepto: string;
  /** Texto decimal. */
  valor: string;
  desde: string | null;
  hasta: string | null;
  /** Solo deducciones: motivo por el que no se edita ni se quita ('' si se puede). */
  bloqueo?: string;
}

interface DeduccionApi extends Omit<Asignacion, 'id'> {
  idAsignacion: number;
  bloqueo: string;
}

// ---- Configuración: seguridad social y conceptos ----

export interface RolNomina {
  id: number;
  codigo: string;
  descripcion: string;
}

export interface CuentasRol {
  idConfiguracion: number | null;
  idRol: number;
  rol: string;
  rolDescripcion: string;
  cuentaDebito: string | null;
  cuentaCredito: string | null;
  nombreDebito: string | null;
  nombreCredito: string | null;
  cuentaDebito100?: string | null;
  cuentaCredito100?: string | null;
  nombreDebito100?: string | null;
  nombreCredito100?: string | null;
}

export interface EntidadSeguridadSocial {
  id: number;
  code: string;
  descripcion: string;
  idTercero: string | null;
  tercero: string;
  /** Por código de rol. */
  cuentasPorRol: Record<string, CuentasRol>;
}
export const ORDENABLES_SEGURIDAD_SOCIAL = ['code', 'descripcion', 'tercero'];

export interface ConceptoNomina {
  id: number;
  codigo: string;
  concepto: string;
  naturaleza: string;
  /** Por código de rol. */
  cuentasPorRol: Record<string, CuentasRol>;
}
export const ORDENABLES_CONCEPTOS = ['codigo', 'concepto'];

export interface CuentaPuc {
  codigo: string;
  nombre: string;
}

// ---- Ajustes y valores del año ----

export interface OpcionAjuste {
  valor: string;
  label: string;
}

export const SECCIONES_AJUSTES = [
  'general',
  'provisiones',
  'seguridad-social',
  'parafiscales',
  'nomina-electronica',
  'certificado',
] as const;
export type SeccionAjustes = (typeof SECCIONES_AJUSTES)[number];

export interface PantallaAjustes {
  secciones: Record<SeccionAjustes, Record<string, string>>;
  claveCertificadoGuardada: boolean;
  ciudad: string;
  etiquetas: Record<string, string>;
  catalogos: {
    ciudades: OpcionAjuste[];
    tiposNota: OpcionAjuste[];
    arl: OpcionAjuste[];
    cajas: OpcionAjuste[];
    riesgosArl: OpcionAjuste[];
    usuarios: OpcionAjuste[];
    listas: Record<string, OpcionAjuste[]>;
  };
}

export interface ValoresAnio {
  id: number;
  anio: number;
  salarioMinimo: string;
  auxilioTransporte: string;
  /** Vacías en años antiguos. */
  uvt: string | null;
  uvtRetencion: string | null;
  activo: boolean;
}
export interface DatosAnio {
  anio: number;
  salarioMinimo: string;
  auxilioTransporte: string;
  uvt: string;
  uvtRetencion: string;
}

// ---- Perfil del empleado (ficha del usuario) ----

export interface OpcionLista {
  id: string;
  label: string;
}

export interface LibranzaPerfil {
  id: number;
  descripcion: string | null;
  nombre_tercero: string | null;
  valor: string;
  cuotas: number;
  pagadas: number;
  resta: string;
}

export interface CiudadIca {
  ciudad: string;
  actividades: Array<{
    nombre: string;
    opciones: Array<{ id: string; label: string; value: string }>;
  }>;
}

export interface PerfilNomina {
  id: number;
  salary: string;
  options: Record<string, string | null>;
  rib_default: number;
  fk_soc: string | null;
  tercero_asignado: { id: number; label: string } | null;
  bancos: Array<{ id: number; label: string; number: string; tipo_cuenta: string }>;
  tipos_cuenta: OpcionLista[];
  metodos_retencion: OpcionLista[];
  tipos_contrato: OpcionLista[];
  servicios_list: Array<{ id: string; label: string; value: string }>;
  ica_list: CiudadIca[];
  semana_habil: OpcionLista[];
  dias_semana: OpcionLista[];
  tipos_arl: OpcionLista[];
  riesgos_arl: OpcionLista[];
  tipos_eps: OpcionLista[];
  tipos_caja: OpcionLista[];
  tipos_afp: OpcionLista[];
  tipos_cesantias: OpcionLista[];
  libranzas_list: LibranzaPerfil[];
  roles_nomina: OpcionLista[];
  centros_costos: OpcionLista[];
}

export interface LiquidacionPerfil {
  rowid: number;
  ref: string | null;
  fecha: string | null;
  periodo_inicio: string | null;
  periodo_fin: string | null;
  fecha_liquidacion: string | null;
  total_devengado: string | null;
}
export const ORDENABLES_LIQUIDACIONES = [
  'rowid',
  'ref',
  'fecha',
  'periodo_inicio',
  'periodo_fin',
  'fecha_liquidacion',
  'total_devengado',
];

export interface NuevaLibranza {
  descripcion: string;
  valor: string;
  cuotas: number;
  pagadas: number;
  fk_tercero: number;
}

export interface CuentaEmpleado {
  rowid: number;
  label: string | null;
  bank: string | null;
  number: string | null;
  iban: string | null;
  bic: string | null;
  default_rib: number;
  fk_banco_pago: number;
  tipo_cuenta: string;
}
export interface BancoAch {
  rowid: number;
  codigo: string;
  nombre: string;
}
export interface DatosCuentaEmpleado {
  label: string;
  bank: string;
  number: string;
  iban: string;
  bic: string;
  fk_banco_pago: number | null;
  tipo_cuenta: 'S' | 'D';
}

// ---- Listado de nóminas e historial (N2) ----

/** Respuesta de las grillas del liquidador (como api_nomina): filas y total. */
interface PaginaNomina<T> {
  rowData: T[];
  count: number;
}

/** 0 borrador, 1 activa (sin validar), 2 liquidada (validada). */
export type EstadoLiquidacion = 0 | 1 | 2;

export interface LiquidacionNomina {
  llt_rowid: number;
  llt_ref: string | null;
  llt_status: EstadoLiquidacion;
  llt_tms: string | null;
  llt_fechainicio: string | null;
  llt_fechafin: string | null;
  llt_fecha_pago: string | null;
  llt_salariosdevengados: string | null;
  llt_pagosnetos: string | null;
  llt_centro_costo: string;
  llt_egresados: number;
}
export const ORDENABLES_LIQUIDACIONES_NOMINA = [
  'llt_rowid',
  'llt_ref',
  'llt_status',
  'llt_fechainicio',
  'llt_fechafin',
  'llt_fecha_pago',
  'llt_tms',
  'llt_salariosdevengados',
  'llt_pagosnetos',
  'llt_centro_costo',
];

export interface EstadisticasNomina {
  total: number;
  borradores: number;
  activas: number;
  liquidadas: number;
  /** Ya formateado con miles. */
  neto_liquidado: string;
}

export interface EmpleadoLiquidacion {
  t_rowid: number;
  t_ref: string | null;
  fullname: string | null;
  ue_cedula: string | null;
  t_fk_user: number;
  t_fecha_liquidacion: string | null;
  t_total_devengado: string | null;
  t_dias_trabajados: string | null;
  t_dias_vacaciones: number;
  t_fondo_solidaridad: string | null;
  t_bono: string | null;
  totalExtras: string | null;
  t_salud: string | null;
  t_pension: string | null;
  t_retencion: string | null;
  t_total_deducido: string | null;
  t_total_neto: string | null;
  t_status: number;
}
export const ORDENABLES_DETALLE = [
  't_rowid',
  't_ref',
  'fullname',
  'ue_cedula',
  't_fecha_liquidacion',
  't_total_devengado',
  't_dias_trabajados',
  't_fondo_solidaridad',
  't_bono',
  't_salud',
  't_pension',
  't_total_neto',
];

export interface HistorialLiquidacion {
  rowid: number;
  tms: string | null;
  tipo_accion: string | null;
  fk_liquidacion: number | null;
  referencia: string | null;
  periodo_inicio: string | null;
  periodo_fin: string | null;
  descripcion: string | null;
  fullname: string;
}
export const ORDENABLES_HISTORIAL = ['fullname', 'tipo_accion', 'referencia', 'descripcion', 'tms'];

export interface CambiosHistorial {
  rowid: number;
  tms: string | null;
  referencia: string | null;
  cambios: string | null;
  fullname: string;
  empleado: string;
}
export const ORDENABLES_CAMBIOS = ['fullname', 'empleado', 'cambios', 'tms'];

export interface AccionUsuario {
  rowid: number;
  tms: string | null;
  descripcion: string | null;
  fullname: string;
  empleado: string;
}
export const ORDENABLES_LOG = ['fullname', 'empleado', 'descripcion', 'tms'];

const pagina = <T>(r: PaginaNomina<T>) => ({ filas: r.rowData, total: r.count });

// ---- Liquidador (N3d) ----

export interface PantallaLiquidador {
  payTerm: number;
  currentYear: number;
  semanaHabil: number;
  usaCentroCosto: boolean;
  centrosCostos: Array<{ rowid: number; fk_padre: number; titulo: string }>;
  advertenciasHorasExtra: string[];
  /** Empleados del grupo de nómina (solo se usan rowid y nombre). */
  aData: Array<{ rowid: number; nombre?: string }>;
}

export const CATEGORIAS_HORAS = [
  ['diurna', 'Extra diurna'],
  ['extraNocturna', 'Extra nocturna'],
  ['nocturna', 'Recargo nocturno'],
  ['dominical', 'Dominical / festivo'],
  ['dominicalNocturna', 'Dominical nocturno'],
  ['dominicalExtra', 'Extra dominical diurna'],
  ['dominicalExtraNocturna', 'Extra dominical nocturna'],
] as const;
export type CategoriaHoras = (typeof CATEGORIAS_HORAS)[number][0];

/** Valores que nómina digita en una fila (devengos y deducciones de nomina2.js). */
export const CAMPOS_DEVENGO = [
  ['bonoOcasional', 'Bono ocasional'],
  ['bonificacion', 'Bonificación'],
  ['dotacion', 'Dotación'],
  ['helpPay', 'Auxilio salarial'],
  ['helpPayNs', 'Auxilio no salarial'],
  ['viaticos', 'Viáticos salariales'],
  ['viaticosNs', 'Viáticos no salariales'],
  ['primaNs', 'Prima no salarial'],
  ['teletrabajo', 'Auxilio de teletrabajo'],
  ['apoyo_sostenimiento', 'Apoyo de sostenimiento'],
  ['anticipos', 'Anticipo salarial'],
  ['indemnizacion', 'Indemnización'],
  ['reintegro', 'Reintegro'],
] as const;
export const CAMPOS_DEDUCCION = [
  ['deduccionOcasional', 'Deducción ocasional'],
  ['anticiposNegativos', 'Descontar anticipo'],
  ['sancionPrivada', 'Sanción privada'],
  ['sancionPublica', 'Sanción pública'],
  ['retencionIca', 'Retención de ICA'],
] as const;
export type CampoManual = (typeof CAMPOS_DEVENGO)[number][0] | (typeof CAMPOS_DEDUCCION)[number][0];

export interface DetalleOcasional {
  concepto?: string | null;
  valor: string | number;
  cuenta?: string | null;
}

/** Lo digitado en el asistente de retención: id del concepto → valor. */
export interface CatalogosRetencion {
  trabajo?: Record<string, string>;
  noConstitutivos?: Record<string, string>;
  exentas?: Record<string, string>;
}

export const CATALOGOS_RETENCION = [
  ['trabajo', 'retenciones', 'Ingresos laborales (rentas de trabajo)'],
  ['noConstitutivos', 'no-constitutivos', 'Ingresos no constitutivos de renta'],
  ['exentas', 'rentas-exentas', 'Rentas exentas y deducciones'],
] as const;

export interface ManualEmpleado {
  excluido?: boolean;
  ajusteDias?: number;
  ajusteMotivo?: string;
  /** Salario básico guardado en la liquidación que se edita. */
  salario?: string;
  detalleHoras?: Array<{ tipo: string; fecha?: string; horas: number }>;
  bonosOcasionalesJson?: DetalleOcasional[];
  deduccionesOcasionalesJson?: DetalleOcasional[];
  horas?: Partial<Record<CategoriaHoras, number>>;
  valores?: Partial<Record<CampoManual, string>>;
  retencion?: { catalogos?: CatalogosRetencion };
}

export interface FilaLiquidador {
  rowid: number;
  nombre: string;
  /** La fila con la forma de nomina2.js (montos como texto decimal). */
  fila: Record<string, unknown>;
  retencion: string | null;
  catalogosRetencion: 'mensual' | 'semestral' | null;
}

export interface ResultadoCalculo {
  inicio: string;
  fin: string;
  inicioPeriodo: string;
  finPeriodo: string;
  diasComercial: number;
  tipoNomina: number;
  filas: FilaLiquidador[];
}

export interface LiquidacionAbierta {
  id: number;
  ref: string;
  soloLectura: boolean;
  anio: number;
  mes: number;
  periodo: number;
  centroCosto: number;
  fechaPago: string;
  empleados: Record<string, ManualEmpleado>;
}

export interface RespuestaGuardarNomina {
  message: string;
  id_liquidacion: number;
  usuarios_ingresados: Record<string, string>;
}

// ---- Desprendibles por correo ----

export interface PlantillaCorreoNomina {
  id: number;
  nombre: string;
  asunto: string;
  mensaje: string;
  propia: boolean;
}
export interface EmpleadoCorreoNomina {
  fk_user: number;
  rowid: number;
  nombre: string;
  cedula: string;
  email: string;
  emailValido: boolean;
  motivo: string;
}
export interface DatosCorreoNomina {
  status: 0 | 1;
  msg?: string;
  nomina?: { id: number; ref: string };
  remitentes?: Array<{ id: string; texto: string }>;
  remitente?: string;
  plantillas?: PlantillaCorreoNomina[];
  plantilla?: number;
  variables?: Record<string, string>;
  asunto?: string;
  mensaje?: string;
  asuntoDefecto?: string;
  mensajeDefecto?: string;
  empleados?: EmpleadoCorreoNomina[];
}
// Provisiones del empleador (llx_provisiones_empleador, filas APR-AAAA-MM)
export interface ProvisionMes {
  lpe_rowid: number;
  lpe_ref: string | null;
  lpe_fecha: string | null;
  lpe_cesantias: string | null;
  lpe_interes_cesantias: string | null;
  lpe_prima_servicios: string | null;
  lpe_provision_vacaciones: string | null;
  lpe_pension: string | null;
  lpe_caja_compensacion: string | null;
  lpe_riesgos_laborales: string | null;
  lpe_salud: string | null;
  lpe_sena: string | null;
  lpe_icbf: string | null;
  lpe_total: string | null;
  lpe_total_neto: string | null;
  lpe_tms: string | null;
  /** Estado de las nóminas del mes: 2 todas validadas, 1 alguna sin validar. */
  nomina_estado: number;
  refs_borrador: string[];
  pago_entidades: { causado: string; pagado: string; pendiente: string; pendientes: number };
}
export const ORDENABLES_PROVISIONES = [
  'lpe_ref',
  'lpe_fecha',
  'lpe_cesantias',
  'lpe_interes_cesantias',
  'lpe_prima_servicios',
  'lpe_provision_vacaciones',
  'lpe_pension',
  'lpe_caja_compensacion',
  'lpe_riesgos_laborales',
  'lpe_salud',
  'lpe_sena',
  'lpe_icbf',
  'lpe_total',
  'lpe_total_neto',
  'lpe_tms',
];
export interface EstadisticasProvisiones {
  year: number;
  meses: number;
  prestaciones: string;
  aportes: string;
  devengado: string;
  ultimo: string;
}
/** Un valor con su explicación (fórmula con los números reales, nota y motivo). */
export interface ExplicacionProvision {
  valor: string | number;
  formula: string;
  nota?: string | null;
  motivo_codigo: string | null;
  motivo_texto: string | null;
}
export interface DetalleProvisionMes {
  year: number;
  month: number;
  liquidaciones: Array<{ id: number; ref: string; status: number }>;
  seleccion: number | null;
  conceptos: Record<string, ExplicacionProvision>;
  encabezados: Record<string, string>;
  difiere_guardado: boolean;
  empleados: Array<{
    fk_user: number;
    nombre: string;
    liquidacion: string;
    base_prestaciones: string | number;
    base_aportes: string | number;
    conceptos: Record<string, ExplicacionProvision>;
  }>;
  liquidaciones_contrato: Array<Record<string, unknown>>;
  avisos: string[];
}
export interface AuditoriaProvisionMes {
  year: number;
  month: number;
  ref: string;
  fk_provision: number | null;
  liquidaciones: Array<{ id: number; ref: string; status: number }>;
  conceptos: Array<{
    concepto: string;
    label: string;
    guardado: string | number;
    esperado: string | number;
    contabilizado: string | number;
    dif_guardado: string | number;
    dif_contable: string | number;
  }>;
  alerta_guardado: boolean;
  alerta_contable: boolean;
}
export interface EntidadPorPagar {
  fk_soc: number;
  nombre: string;
  nit: string | null;
  tipo: string;
  tipo_label: string;
  causado: string | number;
  pagado: string | number;
  pendiente: string | number;
  meses_pendientes?: number;
}
/** Margen del ajuste al peso y cuentas sugeridas de cada concepto de ajuste (configAjustes). */
export interface ConfigAjustesEntidades {
  margen: string;
  /** 1 si la tabla de pagos ya tiene las columnas de ajustes (concepto, nota). */
  ajustes: number;
  cuentas: Record<string, { label: string; cuenta: string; nombre: string | null; texto: string; ok: number }>;
}
export interface PagoEntidadesMes {
  mes: string;
  disponible: number;
  puede_pagar: number;
  bancos: Array<{ id: number; text: string }>;
  refs_borrador: string[];
  entidades: EntidadPorPagar[];
  config?: ConfigAjustesEntidades;
  pagos: Array<{
    doc?: 'egreso' | 'nota';
    fk_egreso: number;
    fk_nota?: number;
    fk_soc: number;
    ref: string | null;
    fecha: string;
    anulado: number;
    nombre: string | null;
    tipo_label: string | null;
    valor: string;
    banco: string | null;
    detalle?: string;
  }>;
}
/** Opción para el excedente de un pago mayor al margen de ajuste al peso. */
export interface OpcionExcedente {
  id: string;
  label: string;
  disponible: number;
  motivo: string;
  cuenta?: string;
  cuenta_texto?: string;
}
export interface MesCorreccion {
  anio: number;
  mes: number;
  clave: string;
  label: string;
  pendiente: string;
}
/** Respuesta de simular o pagar a una entidad: 1 bien, 2 falta el concepto del excedente, 0 error. */
export interface RespuestaPagoEntidad {
  status: number;
  msg: string;
  idEgreso?: number;
  idNota?: number;
  ref?: string;
  valor?: string;
  pendiente?: string;
  excedente?: string;
  margen?: string;
  queda_pendiente?: string;
  falta_cuenta?: string;
  opciones?: OpcionExcedente[];
  meses_correccion?: MesCorreccion[];
  desglose?: Array<{ concepto: string; concepto_label: string; cuenta: string; mes_label: string; valor: string }>;
}
/** Opciones del excedente al pagar o simular. */
export interface OpcionesPagoEntidad {
  concepto?: string;
  mesCorreccion?: string;
  cuentas?: Record<string, string>;
}
/** "Pagar según PILA": la planilla del mes frente a lo pendiente de cada entidad. */
export interface PropuestaPilaEntidades {
  status: number;
  msg?: string;
  mes?: string;
  margen?: string;
  total_pila?: string;
  avisos?: string[];
  entidades?: Array<{
    fk_soc: number;
    nombre: string;
    tipo_label: string;
    causado: string;
    pagado: string;
    pendiente: string;
    pila: string;
    a_pagar: string;
    diferencia: string;
    tratamiento: 'exacto' | 'ajuste' | 'concepto' | 'menor' | 'sin_pendiente' | 'sin_pila';
    bloqueo?: string;
  }>;
}
export interface ConsolidadoEntidades {
  anio: number;
  anios: number[];
  disponible: number;
  entidades: EntidadPorPagar[];
}
export interface RecalculoProvisiones {
  status: 0 | 1;
  msg: string;
  resultados: Array<{ ref: string; status: boolean; msg: string }>;
}

/** Vista previa y resultado de separar una liquidación por centro de costo padre. */
export interface PlanSeparacionNomina {
  status: number;
  puede: boolean;
  errores?: string[];
  grupos?: Array<{ fk_cc: number; titulo: string; ref: string; empleados: number; neto: string }>;
  creadas?: Array<{ id: number; ref: string; titulo: string; empleados: number; neto: string }>;
  msg?: string;
}

/** Error de configuración contable de un empleado al validar (NominaContable::procesar). */
export interface ErrorAsientoNomina {
  id_empleado: number;
  empleado: string;
  tipo: string;
  entidad: string;
  detalle: string;
  solucion: string;
  tab_config?: number;
}

/** Respuesta de validar y contabilizar (o simularlo). */
export interface ResultadoValidarNomina {
  status: 0 | 1;
  msg: string;
  advertencias?: string[];
  errores?: ErrorAsientoNomina[];
  fechaContable?: string;
  simulado?: true;
  resumen?: { lineas: number; debito: string; credito: string };
}

export interface RespuestaCorreoNomina {
  status: 0 | 1;
  msg: string;
  email?: string;
}

// ---- Pagos de nómina (orquestador, web/nomina/pagos) ----

// ---- Familia del empleado (API de Yeison, web/nomina/familia) ----

export type TipoFamilia = 'EMERGENCIA' | 'CARGO' | 'REFERENCIA';

export interface PersonaFamilia {
  rowid: number;
  fk_user: number;
  tipo: TipoFamilia;
  tipo_label: string;
  nombre: string;
  parentesco: string;
  tipo_referencia: string;
  tipo_referencia_label: string;
  tipo_documento: string;
  documento: string;
  fecha_nacimiento: string;
  edad: number | null;
  telefono: string;
  telefono2: string;
  direccion: string;
  ocupacion: string;
  principal: number;
  dependiente: number;
  observaciones: string;
}

export interface OpcionFamilia {
  id: string;
  label: string;
}

export interface FamiliaEmpleado {
  familia: Record<TipoFamilia, PersonaFamilia[]>;
  tipos: OpcionFamilia[];
  tipos_referencia: OpcionFamilia[];
  tipos_documento: OpcionFamilia[];
  parentescos: Record<TipoFamilia, string[]>;
}

export type FiltroFamilia = TipoFamilia | 'TODOS' | 'SIN_EMERGENCIA';

export type FilaContacto = Record<string, string | number | null>;

// ---- Dotación (API de Yeison, web/nomina/dotacion) ----

export interface OpcionTexto {
  id: string;
  label: string;
}

export type FormaDotacion = 'FISICA' | 'VALE' | 'TARJETA';
export type CanalAvisoDotacion = 'no' | 'app' | 'email' | 'app,email';

export interface ContratoDotacion {
  id: number;
  label: string;
  por_defecto: boolean;
  aplica: boolean;
}

export interface ConfigDotacionWeb {
  activa: 0 | 1;
  forma: FormaDotacion;
  /** Texto decimal. */
  tope_smmlv: string;
  meses_minimos: number;
  /** MM-DD. */
  fechas: string[];
  emisor_predeterminado: number | null;
  acta_tipo: number | null;
  avisos: {
    aviso_empleado: CanalAvisoDotacion;
    aviso_entregadores: CanalAvisoDotacion;
    entregadores: number[];
    dias_recordatorio: number;
  };
  canales_aviso: OpcionTexto[];
  usuarios: Opcion[];
  actas: Opcion[];
  inventario: {
    activo: 0 | 1;
    fk_entrepot: number | null;
    causa: string;
    /** Módulo de inventario de Dolibarr activo. */
    modulo: 0 | 1;
    bodegas: Opcion[];
    causas: OpcionTexto[];
  };
  contratos: ContratoDotacion[];
  formas: OpcionTexto[];
}

export interface CatalogosDotacion {
  formas: OpcionTexto[];
  tipos_elemento: OpcionTexto[];
  tipos_medida: OpcionTexto[];
  tipos_emisor: OpcionTexto[];
  formatos_carga: OpcionTexto[];
}

export interface RespuestaConfigDotacion {
  config: ConfigDotacionWeb;
  catalogos: CatalogosDotacion;
  /** AAAA-MM-DD. */
  proxima_fecha: string;
}

export interface EmisorDotacion {
  rowid: number;
  label: string;
  fk_soc: number | null;
  tercero: string | null;
  nit: string | null;
  tipo: string;
  tipo_label: string;
  formato_carga: string;
  formato_label: string;
  meses_inactividad: number | null;
  saldo_minimo: string;
  costo_reposicion: string;
  sin_efectivo: number;
}

export interface ProductoElementoDotacion {
  medida: string;
  fk_product: number;
  ref: string;
  label: string;
}

export interface ElementoDotacion {
  rowid: number;
  label: string;
  productos: ProductoElementoDotacion[];
  productos_txt: string;
  tipo: string;
  tipo_label: string;
  tipo_medida: string;
  tipo_medida_label: string;
  /** En cuántos grupos activos está. */
  grupos: number;
}

export interface ElementoGrupoDotacion {
  fk_elemento: number;
  label: string;
  cantidad: number;
  tipo: string;
  tipo_medida: string;
}

export interface GrupoDotacion {
  rowid: number;
  label: string;
  forma_entrega: string | null;
  forma_label: string;
  note: string | null;
  elementos: ElementoGrupoDotacion[];
  cargos: string[];
  empleados: number;
}

export interface CargoDotacion {
  cargo: string;
  empleados: number;
  con_derecho: number;
  fk_grupo: number | null;
  grupo: string | null;
}

export interface GruposDotacion {
  grupos: GrupoDotacion[];
  cargos: CargoDotacion[];
}

export interface CriterioDotacion {
  clave: 'contrato' | 'salario' | 'antiguedad';
  ok: boolean;
  texto: string;
  detalle: string;
}

export type AplicaDotacion = 'AUTO' | 'SI' | 'NO';

export interface MedidaFichaDotacion {
  tipo: string;
  label: string;
  valor: string;
  requerida: boolean;
  elementos: string[];
}

/** Ficha de dotación del empleado (pestaña Dotación del Perfil de Nómina). */
export interface FichaDotacion {
  activa: 0 | 1;
  fecha_limite: string;
  empleado: {
    fk_user: number;
    nombre: string;
    cedula: string | null;
    cargo: string;
    activo: boolean;
    salario: string;
    fechaingreso: string | null;
    criterios: CriterioDotacion[];
    aplica_automatico: boolean;
    aplica_manual: AplicaDotacion;
    motivo: string | null;
    aplica: boolean;
    fk_grupo_manual: number | null;
    fk_grupo_cargo: number | null;
    fk_grupo: number | null;
    forma_manual: FormaDotacion | null;
  };
  grupo: GrupoDotacion | null;
  origen_grupo: 'empleado' | 'cargo' | null;
  forma: FormaDotacion;
  forma_label: string;
  origen_forma: 'empleado' | 'grupo' | 'general';
  medidas: MedidaFichaDotacion[];
  grupos: Opcion[];
  formas: OpcionTexto[];
  sugerencias_medida: Record<string, string[]>;
}

export interface PeriodoDotacion {
  rowid: number;
  fecha_limite: string;
  label: string;
  estado: 'ABIERTO' | 'CERRADO' | string;
  valor_defecto: string;
  note: string | null;
  total: number;
  entregadas: number;
  pendientes: number;
  no_entregadas: number;
}

export interface InfoPeriodosDotacion {
  periodos: PeriodoDotacion[];
  sugeridas: Array<{ fecha: string; label: string }>;
  emisores: Array<{ id: number; label: string; tipo: string }>;
  formas: OpcionTexto[];
  activa: 0 | 1;
  puede_registrar: boolean;
  acta: { label: string; disenado: number } | null;
  /** null: la entrega física no descuenta del inventario. */
  inventario: { fk_entrepot: number | null; bodegas: Opcion[] } | null;
  motivos_devolucion: OpcionTexto[];
}

export type EstadoEntregaDotacion = 'PENDIENTE' | 'ENTREGADO' | 'NO_ENTREGADO';

export interface EntregaDotacion {
  rowid: number;
  fk_periodo: number;
  fk_user: number;
  nombre: string;
  cedula: string;
  cargo: string | null;
  fk_grupo: number | null;
  grupo: string | null;
  forma_entrega: string;
  forma_label: string;
  estado: EstadoEntregaDotacion;
  estado_label: string;
  fecha_entrega: string | null;
  entregado_por: string;
  fk_emisor: number | null;
  emisor: string | null;
  referencia: string | null;
  /** Texto decimal. */
  valor: string;
  motivo: string | null;
  observaciones: string | null;
  elementos: string;
  sin_medida: number;
  tiene_acta: number;
  acta_firmada: number;
  devoluciones: string;
  fk_entrepot: number | null;
  bodega: string;
}

export interface DetalleEntregaDotacion {
  rowid: number;
  label: string;
  tipo: string | null;
  tipo_medida: string | null;
  tipo_medida_label: string;
  medida: string;
  cantidad: number;
  entregado: number;
  fk_elemento: number | null;
  fk_product: number | null;
  producto_ref: string;
  devuelto: number;
}

export interface EntregaCompletaDotacion extends EntregaDotacion {
  detalle: DetalleEntregaDotacion[];
}

/** Producto y existencia por fila del detalle (0: no descuenta; -1: sin producto para la talla). */
export type InventarioEntregaDotacion = Record<
  string,
  { fk_product: number; ref: string; existencia: string | null }
>;

export interface DevolucionDotacion {
  rowid: number;
  fecha: string | null;
  label: string;
  medida: string;
  cantidad: number;
  motivo: string;
  motivo_label: string;
  reingresa: number;
  medida_nueva: string;
  producto: string;
  producto_nuevo: string;
  bodega: string;
  observaciones: string;
  estado: string;
  registro: string;
}

export interface PazYSalvoDotacion {
  vars: Record<string, string>;
  listas: Array<{ claves: string[]; filas: Array<Record<string, string>> }>;
}

export type OrigenPagoNomina = 'anticipo-vacaciones' | 'cesantias-fondo' | 'prima';
export interface PagoNominaRegistrado {
  idEgreso: number;
  refEgreso: string;
  idNota: number | null;
  refNota: string | null;
  neto: string;
  mensaje: string;
}

// ---- Vacaciones (T6a) ----

export interface EmpleadoVacaciones {
  u_rowid: number;
  fullname: string;
  ue_cedula: string | null;
  u_salary: string | null;
  sinceDate: string;
  semana_habil: number;
  dia_descanso: number | null;
  es_rotativo: boolean;
  dias_trabajados: number;
  diasCausados: number;
  diasCausadosExactos: string;
  diasTomados: string;
  diasDisponibles: number;
  /** Solicitud aprobada en el Libro de vacaciones sin registrar (precarga Programar). */
  solicitud?: SolicitudAprobadaLibro | null;
}
export interface SolicitudAprobadaLibro {
  id: number;
  inicio: string;
  dias: number;
  fin: string;
  regreso: string | null;
}
export interface RegistroVacaciones {
  rowid: number;
  fk_user: number;
  fullname: string;
  cedula: string | null;
  inicia_vacaciones: string | null;
  vuelve_vacaciones: string | null;
  dias_vacaciones: number;
  dias_anteriores: number;
  valor_vacaciones: string;
  fk_egreso: number;
  ref_egreso: string | null;
  estado_pago: string;
  trabajadas: string;
}
export interface VacacionPendientePago {
  vac_rowid: number;
  vac_ref: string;
  fk_user: number;
  fullname: string;
  inicia_vacaciones: string | null;
  vuelve_vacaciones: string | null;
  dias_vacaciones: number;
  valor_vacaciones: string;
  nomina_borrador: string;
}
export interface AnticipoVacacionesWeb {
  valor: string;
  dias_descanso: number;
  valor_descanso: string;
  total: string;
  salud: string;
  pension: string;
  fondo_solidaridad: string;
  retencion: string;
  neto: string;
  aporte_pension_empresa: string;
  aporte_caja: string;
  provision_usada: string;
  gasto: string;
  saldo_provision: string;
}
export interface EstadisticasVacaciones {
  empleados: number;
  total_registros: number;
  pendientes_pago: number;
  /** Ya formateado como el PHP ("$1.234.567"). */
  valor_pendiente: string;
}
/** Fila de "Primas por registrar" (listPrimasUsuarios). Dinero como texto decimal. */
export interface PrimaPorRegistrar {
  u_rowid: number;
  fullname: string;
  ue_cedula: string | null;
  ue_fechaingreso: string | null;
  /** Salario promedio del semestre (sin el auxilio, que va en auxilio_transporte). */
  u_salary: string;
  dias_trabajados: number;
  dias_calculo_base: number;
  dias_descuento: number;
  dias_descuento_detalle: Array<{ dias: number; tipo: string }>;
  dias_liquidados: number;
  auxilio_transporte: string;
  base_calculo: string;
  pagoPrima: string;
  anticipado: string;
  periodo: string;
  u_novedades: string;
  has_variation: boolean;
  num_nominas: number;
}
/** Prima registrada sin egreso validado (primasPendientesEgreso); valor_prima es el saldo. */
export interface PrimaPendienteEgreso {
  pri_rowid: number;
  pri_ref: string;
  fk_user: number;
  fullname: string;
  semestre: number;
  anio: number;
  periodo: string;
  dias_trabajados: number;
  base_prima: string;
  valor_prima: string;
  fk_egreso: number | null;
}
export interface PrimaRegistradaEmpleado {
  rowid: number;
  u_rowid: number;
  fullname: string;
  cedula: string | null;
  fechaingreso: string | null;
  dias_trabajados: number;
  base_prima: string;
  valor_prima: string;
  tms: string | null;
  fk_egreso: number | null;
  egreso_estado: number | null;
  ref_egreso: string | null;
}
/** Un semestre del historial de primas, con el detalle por empleado. */
export interface SemestrePrimas {
  ref: string;
  anio: number;
  semestre: number;
  periodo: string;
  valor_prima: string;
  total_empleados: number;
  usuarios: PrimaRegistradaEmpleado[];
}
/** Causado, anticipado y disponible por empleado (anticiposPrima). */
export interface AnticipoPrimaEmpleado {
  fk_user: number;
  fullname: string;
  cedula: string | null;
  dias: number;
  base: string;
  causado: string;
  anticipado: string;
  disponible: string;
  liquidada: boolean;
  nota: string;
  /** Prima creada en "Crear Primas": se paga con egreso si `pagable` (origen `prima`). */
  prima_creada: {
    id: number;
    ref: string;
    valor: string;
    dias: number;
    saldo: string;
    pagable: boolean;
  } | null;
  anticipos: Array<{
    id: number;
    ref: string;
    fecha: string;
    valor: string;
    neto: string;
    vigente: boolean;
  }>;
}
/** Liquidación previa de un anticipo de prima (status 0: no se puede, con el motivo en msg). */
export interface LiquidacionAnticipoPrima {
  status: 0 | 1;
  msg: string;
  dias?: number;
  base?: string;
  causado?: string;
  anticipado?: string;
  disponible?: string;
  valor?: string;
  retencion?: string;
  neto?: string;
  provision_usada?: string;
  gasto?: string;
  saldo_provision?: string;
  desde?: string;
  hasta?: string;
}
export interface EstadisticasPrimas {
  empleados: number;
  total_registros: number;
  pendientes_pago: number;
  /** Ya formateado como el PHP ("$1.234.567"). */
  valor_pendiente: string;
  semestre: number;
  year: number;
}
export const ORDENABLES_PRIMAS_PENDIENTES_EGRESO = [
  'fullname',
  'pri_rowid',
  'anio',
  'semestre',
  'valor_prima',
];
export const ORDENABLES_HISTORIAL_PRIMAS = ['ref', 'anio', 'semestre'];
export const ORDENABLES_ANTICIPOS_PRIMA = ['fullname', 'cedula'];
/** Fila de cesantías por registrar del año (listCesantiasUsuarios). Dinero como texto decimal. */
export interface CesantiaPorLiquidar {
  u_rowid: number;
  fullname: string;
  ue_fechaingreso: string;
  /** Fecha de corte AAAA-MM-DD. */
  actualYear: string;
  ncss_descripcion: string | null;
  base: string;
  diasTrabajados: number;
  totalCesantias: string;
  totalCesantiasInteres: string;
  fechaInicio: string;
  dias360: number;
  diasNoComputables: number;
  diasLiquidados: number;
  auxilio: string;
  origenBase: string;
  proyectado: boolean;
}
/** Cesantías registradas (Historial). */
export interface CesantiaRegistrada {
  ces_rowid: number;
  ces_ref: string;
  u_rowid: number;
  fullname: string;
  u_salary: string;
  ue_fechaingreso: string | null;
  c_fecha: string | null;
  ncss_descripcion: string | null;
  diasTrabajados: number;
  c_interes_cesantias: string;
  c_valor_cesantias: string;
  fk_egreso: number;
  egreso_estado: number | null;
  ref_egreso: string | null;
}
/** Cesantías registradas sin egreso validado. */
export interface CesantiaPendienteEgreso {
  ces_rowid: number;
  ces_ref: string;
  fk_user: number;
  fullname: string;
  fecha_corte: string | null;
  anio: number;
  dias_trabajados: number;
  base_cesantias: string;
  valor_cesantias: string;
  interes_cesantias: string;
  ncss_descripcion: string | null;
}
export const ORDENABLES_HISTORIAL_CESANTIAS = [
  'u_rowid',
  'fullname',
  'ue_fechaingreso',
  'c_fecha',
  'u_salary',
  'ncss_descripcion',
  'c_interes_cesantias',
  'c_valor_cesantias',
];
export const ORDENABLES_CESANTIAS_PENDIENTES = ['fullname', 'anio'];
export const ORDENABLES_EMPLEADOS_VACACIONES = [
  'fullname',
  'u_rowid',
  'ue_cedula',
  'u_salary',
  'sinceDate',
];
export const ORDENABLES_REGISTROS_VACACIONES = [
  'fullname',
  'cedula',
  'vac_ref',
  'inicia_vacaciones',
  'vuelve_vacaciones',
  'dias_vacaciones',
  'dias_anteriores',
  'valor_vacaciones',
  'ref_egreso',
  'estado_pago',
];

// ---- Novedades: incapacidades, licencias e inasistencias (T7a) ----

/** Tipo de la ruta: incapacitar, licencia o inasistencia. */
export type TipoNovedad = 'incapacitar' | 'licencia' | 'inasistencia';

export interface NovedadListado {
  tipo_id: number;
  tipo_novedad: 'Incapacidad' | 'Licencia' | 'Inasistencia';
  rowid: number;
  fk_user: number;
  nombre: string | null;
  cedula: string | null;
  fecha_inicio: string | null;
  /** Día de regreso (el primer día que vuelve a trabajar). */
  fecha_fin: string | null;
  dias: number;
  detalle_tipo: string;
  remunerado_texto: string;
  suspendido_texto: string;
  soportes: Array<{ name: string; url: string }>;
}
export const ORDENABLES_NOVEDADES = [
  'tipo_novedad',
  'nombre',
  'cedula',
  'fecha_inicio',
  'fecha_fin',
  'dias',
  'detalle_tipo',
  'remunerado_texto',
  'suspendido_texto',
];

export interface EmpleadoNovedad {
  rowid: number;
  fullname: string;
  statut: number;
  cedula: string | null;
}

export interface TipoLicencia {
  rowid: number;
  label: string;
  code: number | string;
}

/** Lo que tiene guardado una novedad (para editarla). */
export interface NovedadGuardada {
  tipo: TipoNovedad;
  id: number;
  idUsuario: number;
  inicio: string;
  regreso: string;
  dias: number;
  origen: number;
  pagoCompleto: boolean;
  tipoLicencia: number;
  concepto: string;
  remunerada: boolean;
  suspendida: boolean;
}

export interface FormularioNovedad {
  tipo: TipoNovedad;
  usuario_id: number;
  fecha_inicio: string;
  cantidad_dias: number;
  fecha_regreso?: string;
  origen_id?: number;
  pago_completo?: number;
  tipo_licencia_id?: number;
  concepto?: string;
  es_remunerado?: number;
  es_suspendido?: number;
}

export interface ResultadoNovedad {
  status: number;
  message: string;
  id?: number;
}

// ---- Liquidación de contrato / retiro (T7b) ----

/** Parámetros de la liquidación (los mismos de la consulta y de aprobar). */
export interface ParametrosRetiro {
  finContrato?: string;
  inicioSociales?: string;
  promedioVariable?: string;
  pendientes?: string;
  bono?: string;
  sinJustaCausa?: string;
  finPactado?: string;
}

/** Lo que usa la pantalla de la liquidación (montos como texto decimal). */
/** Rol de nómina para turnos (web/nomina/turnos/roles). */
export interface RolTurnos {
  id: number;
  codigo: string;
  descripcion: string;
}

/** Concepto de turno (web/nomina/turnos/list-conceptos); horas como texto decimal. */
export interface ConceptoTurno {
  id: number;
  fk_rol: number | null;
  codigo: string;
  horas: string;
  hora_inicio: string | null;
  hora_fin: string | null;
  aplica_almuerzo: boolean;
  hora_inicio_almuerzo: string | null;
  duracion_almuerzo_min: number | null;
  aplica_break: boolean;
  hora_inicio_break: string | null;
  duracion_break_min: number | null;
  es_laborable: boolean;
  descripcion: string | null;
  color: string | null;
  tambien_en: Array<{ rol_descripcion: string; horas: string }>;
}

/** Lo que se manda al crear o cambiar un concepto de turno. */
export interface DatosConceptoTurno {
  fk_rol?: number | null;
  codigo: string;
  horas: string;
  hora_inicio: string | null;
  hora_fin: string | null;
  aplica_almuerzo: boolean;
  hora_inicio_almuerzo: string | null;
  duracion_almuerzo_min: number | null;
  aplica_break: boolean;
  hora_inicio_break: string | null;
  duracion_break_min: number | null;
  es_laborable: boolean;
  descripcion: string;
  color: string;
}

/** Día del cuadro de turnos (tipo_dia: normal, domingo, festivo o domingo_festivo). */
export interface DiaTurnos {
  fecha: string;
  dow: string;
  tipo_dia: string;
  festivo_nombre: string | null;
}

/** Turno asignado a un empleado en un día (horas como texto decimal). */
export interface AsignacionTurno {
  id: number;
  fk_user: number;
  fecha: string;
  fk_turno_tipo: number;
  codigo: string;
  color: string | null;
  horas: string;
  hora_inicio: string | null;
  hora_fin: string | null;
  horas_manual: string | null;
  horas_manual_inicio: string | null;
  horas_manual_fin: string | null;
  es_laborable: boolean;
  descripcion: string | null;
  sin_soporte: boolean;
  /** Viene de una novedad (vacación, incapacidad, licencia o inasistencia): no se edita aquí. */
  bloqueada: boolean;
  comentario_fichaje: string | null;
  fichado: boolean;
  confirmado_sin_fichaje: boolean;
}

/** Semana que pasa del límite de horas (o ya confirmada), en el cuadro. */
export interface ExcesoSemanaTurnos {
  semana_inicio: string;
  semana_fin: string;
  programadas: string;
  trabajadas: string;
  exceso: string;
  diasNoCuentan: Array<{ fecha: string; motivo: string }>;
  confirmado: {
    horas: string;
    horas_calculadas: string;
    nota: string | null;
    usuario: string;
    fecha: string | null;
  } | null;
  /** El exceso calculado cambió después de confirmarlo: hay que volver a confirmar. */
  cambio: boolean;
}

/** Exceso semanal de un empleado con los días trabajados (web/nomina/turnos/exceso-semana). */
export interface ExcesoEmpleadoTurnos {
  limite: number;
  semanas: Array<
    ExcesoSemanaTurnos & {
      dias: Array<{ fecha: string; horas: string; hora_inicio: string; hora_fin: string }>;
    }
  >;
}

/** Turno asignado contra la marcación real de un día (web/nomina/turnos/informe-fichaje). */
export interface FilaFichajeTurnos {
  fk_user: number;
  empleado: string;
  fecha: string;
  turno_codigo: string;
  turno_color: string | null;
  turno_desc: string | null;
  es_laborable: number;
  entrada: string | null;
  salida: string | null;
  horas_reales: string | null;
  /** 1 fichó como se esperaba; 0 no (o fichó un día no laborable); null no aplica. */
  coincide: number | null;
}

/** Marcación de integrostime de un día (web/nomina/turnos/marcaciones-dia). */
export interface MarcacionTurnos {
  tipo: number;
  tipo_label: string;
  fecha_hora: string;
  origen: string | null;
  observaciones: string | null;
}

/** El período del cuadro de turnos (web/nomina/turnos/abrir-periodo). */
export interface PeriodoTurnos {
  tipo_nomina: number;
  anio: number;
  mes: number;
  subperiodo: number | null;
  periodo_inicio: string;
  periodo_fin: string;
  vinculado: boolean;
  dias: DiaTurnos[];
  empleados: Array<{
    id: number;
    nombre: string;
    fk_rol: number | null;
    rol_descripcion: string | null;
  }>;
  asignaciones: AsignacionTurno[];
  limite_horas_semanal: number;
  excesos_semana: Record<string, ExcesoSemanaTurnos[]>;
}

/** Semana de lunes a domingo de un mes (web/nomina/turnos/semanas-mes). */
export interface SemanaMesTurnos {
  numero: number;
  inicio: string;
  fin: string;
  label: string;
}

/** Cambio de una casilla del cuadro (web/nomina/turnos/historial-celda). */
export interface CambioCeldaTurno {
  accion: number;
  accion_label: string;
  codigo_anterior: string | null;
  codigo_nuevo: string | null;
  usuario: string | null;
  fecha_hora: string;
}

/** Solicitud de horas extra que se cruza con las horas manuales de un día. */
export interface CruceHorasExtra {
  fecha: string;
  hora_desde: string;
  hora_hasta: string;
  estado: string;
}

/** Jornada horaria del empleado (web/nomina/jornada/:idUsuario); cada cambio devuelve la completa. */
export interface JornadaEmpleado {
  jornada: {
    rowid: number;
    fk_user: number;
    fk_iac_profile: number | null;
    profile_label: string | null;
    active: number;
  } | null;
  segments: Array<{ rowid: number; day_of_week: number; time_start: string; time_end: string }>;
  profiles: Array<{ rowid: number; label: string }>;
  fcEvents: Array<{
    daysOfWeek: number[];
    startTime: string;
    endTime: string;
    color: string;
    title: string;
    extendedProps: { rowid: number } | { esDescanso: true };
  }>;
  allowedDays: number[];
  schedule_config: {
    semana_habil: number | null;
    semana_habil_label: string;
    dia_descanso: number | null;
    dia_descanso_label: string | null;
  };
}

export interface DatosFranja {
  day_of_week: number;
  time_start: string;
  time_end: string;
}

/** Solicitud de horas extra de integrostime (GET web/nomina/horas-extra/pendientes|historial). */
export interface SolicitudHorasExtra {
  id: number;
  fk_user: number;
  empleado: string;
  fecha: string;
  hora_desde: string;
  hora_hasta: string;
  /** Texto decimal ("2.5"). */
  horas_solicitadas: string;
  actividad: string | null;
  estado: 'pendiente' | 'aprobado' | 'rechazado' | string;
  horas_aprobadas: string | null;
  fk_user_aprobador: number | null;
  aprobador: string;
  fecha_aprobacion: string | null;
  comentario_aprobacion: string | null;
  date_creation: string | null;
}

export interface LiquidacionRetiro {
  user: {
    name: string;
    salary: string;
    cedula: string | null;
    fechaingreso: string | null;
    tipo_contrato: string | number | null;
  };
  total_dias_trabajados: { y: number; m: number; d: number; totaldays: number };
  inicio_sociales_calculo: string | null;
  promedio_variable_sugerido: string;
  promedio_variable_manual: string;
  periodo_sin_pagar: { inicio: string; fin: string; dias: number };
  horas_extras: {
    advertencias?: string[];
    tipos: Record<string, { label: string; horas: string; valor: string }>;
  };
  dias_sueldo_pendiente: string;
  novedades: unknown[];
  inicio_cesantia: string;
  dias_trabajados_cesantias: number;
  fecha_termina_contrato: string;
  indemnizacion: {
    aplica: boolean;
    motivo: string;
    dias: string;
    valor: string;
    sin_justa_causa: boolean;
    fin_pactado: string | null;
  };
  total_dias_restantes_vacaciones: string;
  fecha_ultima_vacaciones: string | null;
  prima_ya_pagada: boolean;
  fecha_prima: string | null;
  total_dias_restantes_prima: number;
  base_seguridad_social: string;
  base_prestaciones: string;
  base_vacaciones: string;
  pendientes: string;
  bono: string;
  contrato_civil: boolean;
  resumen_liquidacion: {
    devengos: Record<string, string>;
    deducciones: Record<string, string>;
    total_devengos: string;
    total_deducciones: string;
    neto: string;
  };
  ajustes: { retiro?: { sin_justa_causa: boolean; fin_pactado: string | null } };
  aprobacion?: {
    aprobada: boolean;
    razon: string | null;
    fecha: string | null;
    con_egreso: boolean;
  };
}

/** Entidad de seguridad social del mes con su código PILA (pila/revisar). */
export interface EntidadPila {
  rowid: number;
  tipo: 'AFP' | 'EPS' | 'CAJA' | 'ARL' | string;
  nombre: string;
  codigo_pila: string;
  sugerido: string;
  empleados: number;
}

/** Datos de la empresa para la planilla (constantes NOMINA_PILA_*). */
export interface ConfigPila {
  actividad_arl: string;
  horas_dia: number;
  tipo_aportante: string;
  centro_trabajo: number;
}

/** Revisión de la planilla PILA del mes. */
export interface RevisionPila {
  status: number;
  avisos: string[];
  faltan_codigos: number[];
  resumen: {
    cotizantes: number;
    lineas: number;
    total_ibc: number;
    periodo_pension: string;
    periodo_salud: string;
  } | null;
  borrador: boolean;
  archivo: string;
  aportes_empleador: { pension: number; caja: number; arl: number } | null;
  entidades: EntidadPila[];
  config: ConfigPila;
  puede_configurar: boolean;
}

const BASE = '/api/web/nomina';
const DOTACION = `${BASE}/dotacion`;
const NOMINAS = `${BASE}/nominas`;
const CONF = `${BASE}/configuracion`;

/** Llamadas a la API de nómina (apagada con 404 mientras NOMINA_WEB no esté encendida). */
/** Documento de nómina electrónica de un empleado en el mes (vista previa sin firmar). */
export interface DocumentoNominaElectronica {
  fk_user: number;
  nombre: string;
  cedula: string;
  consecutivo: number;
  periodo_inicio: string;
  periodo_fin: string;
  fecha_ingreso: string;
  dias: number;
  devengados: string;
  deducciones: string;
  neto: string;
  listo: boolean;
  avisos: string[];
  conceptos: Array<{
    grupo: 'devengado' | 'deduccion';
    concepto: string;
    cantidad: string;
    valor: string;
  }>;
}

/** Vista previa de la nómina electrónica del mes. */
export interface PreviaNominaElectronica {
  status: 0 | 1;
  anio: number;
  mes: number;
  avisos: string[];
  resumen: {
    empleados: number;
    listos: number;
    devengados: string;
    deducciones: string;
    neto: string;
  };
  empleados: DocumentoNominaElectronica[];
}

/** Datos del certificado de ingresos y retenciones (Formulario 220). */
export interface DatosCertificado220 {
  anio: number;
  retenedor: { nit: string; dv: string; razon_social: string };
  trabajador: {
    tipo_documento: string;
    documento: string;
    primer_apellido: string;
    segundo_apellido: string;
    primer_nombre: string;
    otros_nombres: string;
  };
  periodo: {
    desde: string;
    hasta: string;
    fecha_expedicion: string;
    lugar: string;
    cod_dpto: string;
    cod_ciudad: string;
  };
  casillas: Record<string, number>;
  tiene_liquidacion_contrato: boolean;
}
export type RespuestaCertificado220 =
  | { status: 0; msg: string; anios: [] }
  | { status: 1; anios: number[]; datos: DatosCertificado220 };

@Injectable({ providedIn: 'root' })
export class NominaApi {
  private readonly http = inject(HttpClient);

  // Configuración
  empleados(q: ConsultaServidor): Promise<PantallaEmpleados> {
    return firstValueFrom(this.http.post<PantallaEmpleados>(`${CONF}/empleados/consulta`, q));
  }
  guardarCuentaEmpresa(id: number, idCuentaEmpresa: number | null): Promise<unknown> {
    return firstValueFrom(
      this.http.put(`${CONF}/empleados/${id}/cuenta-empresa`, { idCuentaEmpresa }),
    );
  }
  cuentasEmpleado(id: number): Promise<CuentasEmpleadoNomina> {
    return firstValueFrom(
      this.http.get<CuentasEmpleadoNomina>(`${CONF}/empleados/${id}/cuentas`),
    );
  }
  elegirCuentaPredeterminada(id: number, idCuenta: number): Promise<CuentasEmpleadoNomina> {
    return firstValueFrom(
      this.http.put<CuentasEmpleadoNomina>(`${CONF}/empleados/${id}/cuenta-predeterminada`, {
        idCuenta,
      }),
    );
  }
  bonos(id: number): Promise<{ asignados: Asignacion[]; catalogo: Opcion[] }> {
    return firstValueFrom(
      this.http.get<{ asignados: Asignacion[]; catalogo: Opcion[] }>(
        `${CONF}/empleados/${id}/bonos`,
      ),
    );
  }
  guardarBonos(id: number, bonos: Asignacion[], eliminados: number[]): Promise<unknown> {
    return firstValueFrom(
      this.http.put(`${CONF}/empleados/${id}/bonos`, { bonos: bonos.map(sinBloqueo), eliminados }),
    );
  }
  async deducciones(
    id: number,
  ): Promise<{ asignados: Asignacion[]; catalogo: Array<Opcion & { valor: string }> }> {
    const r = await firstValueFrom(
      this.http.get<{ asignadas: DeduccionApi[]; catalogo: Array<Opcion & { valor: string }> }>(
        `${CONF}/empleados/${id}/deducciones`,
      ),
    );
    return {
      asignados: r.asignadas.map(({ idAsignacion, ...d }) => ({ id: idAsignacion, ...d })),
      catalogo: r.catalogo,
    };
  }
  guardarDeducciones(
    id: number,
    deducciones: Asignacion[],
    eliminados: number[],
  ): Promise<unknown> {
    return firstValueFrom(
      this.http.put(`${CONF}/empleados/${id}/deducciones`, {
        deducciones: deducciones.map(sinBloqueo),
        eliminados,
      }),
    );
  }
  seguridadSocial(
    q: ConsultaServidor,
  ): Promise<{ filas: EntidadSeguridadSocial[]; total: number; roles: RolNomina[] }> {
    return firstValueFrom(
      this.http.post<{ filas: EntidadSeguridadSocial[]; total: number; roles: RolNomina[] }>(
        `${CONF}/seguridad-social/consulta`,
        q,
      ),
    );
  }
  asignarTercero(id: number, idTercero: number | null): Promise<unknown> {
    return firstValueFrom(this.http.put(`${CONF}/seguridad-social/${id}/tercero`, { idTercero }));
  }
  cuentasSeguridadSocial(
    id: number,
    idRol: number,
    cuentas: { cuentaDebito: string | null; cuentaCredito: string | null },
  ): Promise<unknown> {
    return firstValueFrom(this.http.put(`${CONF}/seguridad-social/${id}/roles/${idRol}`, cuentas));
  }
  conceptos(
    q: ConsultaServidor,
  ): Promise<{ filas: ConceptoNomina[]; total: number; roles: RolNomina[] }> {
    return firstValueFrom(
      this.http.post<{ filas: ConceptoNomina[]; total: number; roles: RolNomina[] }>(
        `${CONF}/conceptos/consulta`,
        q,
      ),
    );
  }
  cuentasConcepto(
    id: number,
    idRol: number,
    cuentas: {
      cuentaDebito: string | null;
      cuentaCredito: string | null;
      cuentaDebito100: string | null;
      cuentaCredito100: string | null;
    },
  ): Promise<unknown> {
    return firstValueFrom(this.http.put(`${CONF}/conceptos/${id}/roles/${idRol}`, cuentas));
  }
  terceros(q: string): Promise<Opcion[]> {
    return firstValueFrom(this.http.get<Opcion[]>(`${CONF}/terceros`, { params: { q } }));
  }
  cuentasPuc(q: string): Promise<CuentaPuc[]> {
    return firstValueFrom(this.http.get<CuentaPuc[]>(`${CONF}/cuentas-puc`, { params: { q } }));
  }

  // Ajustes y valores del año
  ajustes(): Promise<PantallaAjustes> {
    return firstValueFrom(this.http.get<PantallaAjustes>(`${BASE}/ajustes`));
  }
  guardarAjustes(
    seccion: SeccionAjustes,
    valores: Record<string, string>,
  ): Promise<PantallaAjustes> {
    return firstValueFrom(this.http.put<PantallaAjustes>(`${BASE}/ajustes/${seccion}`, valores));
  }
  valoresAnuales(): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.get<ValoresAnio[]>(`${BASE}/valores-anuales`));
  }
  crearAnio(d: DatosAnio): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.post<ValoresAnio[]>(`${BASE}/valores-anuales`, d));
  }
  modificarAnio(id: number, d: DatosAnio): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.put<ValoresAnio[]>(`${BASE}/valores-anuales/${id}`, d));
  }
  activarAnio(id: number, activo: boolean): Promise<ValoresAnio[]> {
    return firstValueFrom(
      this.http.put<ValoresAnio[]>(`${BASE}/valores-anuales/${id}/activo`, { activo }),
    );
  }
  eliminarAnio(id: number): Promise<ValoresAnio[]> {
    return firstValueFrom(this.http.delete<ValoresAnio[]>(`${BASE}/valores-anuales/${id}`));
  }

  // Perfil del empleado
  perfil(idUsuario: number): Promise<PerfilNomina> {
    return firstValueFrom(this.http.get<PerfilNomina>(`${BASE}/perfil/${idUsuario}`));
  }
  guardarCampo(idUsuario: number, campo: string, valor: string | null): Promise<{ msg: string }> {
    return firstValueFrom(
      this.http.put<{ msg: string }>(`${BASE}/perfil/${idUsuario}/campos/${campo}`, { valor }),
    );
  }
  agregarLibranza(
    idUsuario: number,
    l: NuevaLibranza,
  ): Promise<{ msg: string; libranzas_list: LibranzaPerfil[] }> {
    return firstValueFrom(
      this.http.post<{ msg: string; libranzas_list: LibranzaPerfil[] }>(
        `${BASE}/perfil/${idUsuario}/libranzas`,
        l,
      ),
    );
  }
  anularLibranza(
    idUsuario: number,
    id: number,
  ): Promise<{ msg: string; libranzas_list: LibranzaPerfil[] }> {
    return firstValueFrom(
      this.http.delete<{ msg: string; libranzas_list: LibranzaPerfil[] }>(
        `${BASE}/perfil/${idUsuario}/libranzas/${id}`,
      ),
    );
  }
  guardarDeduccion(idUsuario: number, concepto: string, valor: string): Promise<{ msg: string }> {
    return firstValueFrom(
      this.http.put<{ msg: string }>(`${BASE}/perfil/${idUsuario}/deducciones/${concepto}`, {
        valor,
      }),
    );
  }
  liquidaciones(
    idUsuario: number,
    q: ConsultaServidor,
  ): Promise<{ filas: LiquidacionPerfil[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: LiquidacionPerfil[]; total: number }>(
        `${BASE}/perfil/${idUsuario}/liquidaciones/consulta`,
        q,
      ),
    );
  }
  cuentas(
    idUsuario: number,
  ): Promise<{ ribs: CuentaEmpleado[]; bancos: BancoAch[]; editable: boolean }> {
    return firstValueFrom(
      this.http.get<{ ribs: CuentaEmpleado[]; bancos: BancoAch[]; editable: boolean }>(
        `${BASE}/perfil/${idUsuario}/bancos`,
      ),
    );
  }
  guardarCuenta(
    idUsuario: number,
    idCuenta: number | null,
    d: DatosCuentaEmpleado,
  ): Promise<{ rowid: number }> {
    const url = `${BASE}/perfil/${idUsuario}/bancos`;
    return firstValueFrom(
      idCuenta === null
        ? this.http.post<{ rowid: number }>(url, d)
        : this.http.put<{ rowid: number }>(`${url}/${idCuenta}`, d),
    );
  }
  eliminarCuenta(idUsuario: number, idCuenta: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${BASE}/perfil/${idUsuario}/bancos/${idCuenta}`));
  }

  // Listado de nóminas e historial
  async liquidacionesNomina(
    anio: number,
    mes: number,
    q: ConsultaServidor,
  ): Promise<{ filas: LiquidacionNomina[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<LiquidacionNomina>>(`${NOMINAS}/consulta`, {
          year: anio,
          month: mes,
          ...q,
        }),
      ),
    );
  }
  estadisticas(anio: number): Promise<EstadisticasNomina> {
    return firstValueFrom(
      this.http.get<EstadisticasNomina>(`${NOMINAS}/estadisticas`, {
        params: { year: String(anio) },
      }),
    );
  }
  async totalLiquidacion(id: number): Promise<Record<string, string | null> | null> {
    return (
      await firstValueFrom(
        this.http.get<{ data: Record<string, string | null> | null }>(`${NOMINAS}/${id}`),
      )
    ).data;
  }
  async empleadosLiquidacion(
    id: number,
    q: ConsultaServidor,
    soloSinEgreso = false,
  ): Promise<{ filas: EmpleadoLiquidacion[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<EmpleadoLiquidacion>>(
          `${NOMINAS}/${id}/empleados/consulta`,
          soloSinEgreso ? { ...q, soloSinEgreso: true } : q,
        ),
      ),
    );
  }
  eliminarLiquidacion(id: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${NOMINAS}/${id}`));
  }
  eliminarFilaEmpleado(idFila: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${NOMINAS}/empleados/${idFila}`));
  }
  async historial(q: ConsultaServidor): Promise<{ filas: HistorialLiquidacion[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<HistorialLiquidacion>>(`${NOMINAS}/historial/consulta`, q),
      ),
    );
  }
  async cambiosHistorial(
    ids: { fk_liquidacion?: number; fk_historial?: number },
    q: ConsultaServidor,
  ): Promise<{ filas: CambiosHistorial[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<CambiosHistorial>>(`${NOMINAS}/historial/campos/consulta`, {
          ...ids,
          ...q,
        }),
      ),
    );
  }
  async acciones(q: ConsultaServidor): Promise<{ filas: AccionUsuario[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<AccionUsuario>>(`${NOMINAS}/log/consulta`, q),
      ),
    );
  }

  // Liquidador
  pantallaLiquidador(): Promise<PantallaLiquidador> {
    return firstValueFrom(this.http.get<PantallaLiquidador>(`${BASE}/liquidacion/pantalla`));
  }
  calcularNomina(entrada: {
    anio: number;
    mes: number;
    periodo: number;
    centroCosto: number;
    idLiquidacion: number;
    empleados: Record<string, ManualEmpleado>;
  }): Promise<ResultadoCalculo> {
    return firstValueFrom(
      this.http.post<ResultadoCalculo>(`${BASE}/liquidacion/calcular`, entrada),
    );
  }
  /** Catálogo del asistente de retención (mensual o semestral): conceptos con rowid y label. */
  catalogoRetencion(
    tipo: string,
    semestral: boolean,
  ): Promise<Array<{ rowid: string | number; label: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ rowid: string | number; label: string }>>(
        `${BASE}/conceptos/catalogos/${tipo}${semestral ? '/semestrales' : ''}`,
      ),
    );
  }
  abrirLiquidacion(id: number): Promise<LiquidacionAbierta> {
    return firstValueFrom(this.http.get<LiquidacionAbierta>(`${BASE}/liquidacion/${id}/edicion`));
  }
  guardarNomina(cuerpo: {
    starttimepayroll: string;
    endtimepay: string;
    paytime: string;
    centroCosto: number;
    status: 1;
    idLiquidacion: number;
    aPayroll: Array<Record<string, unknown>>;
  }): Promise<RespuestaGuardarNomina> {
    return firstValueFrom(this.http.post<RespuestaGuardarNomina>(NOMINAS, cuerpo));
  }
  recalcularProvisiones(starttimepayroll: string): Promise<{ message: string; status: number }> {
    return firstValueFrom(
      this.http.post<{ message: string; status: number }>(
        `${BASE}/provisiones/recalcular-por-nomina`,
        { starttimepayroll, status: 1 },
      ),
    );
  }

  // Desprendibles por correo
  datosCorreo(idNomina: number): Promise<DatosCorreoNomina> {
    return firstValueFrom(
      this.http.get<DatosCorreoNomina>(`${NOMINAS}/${idNomina}/desprendibles/correo`),
    );
  }
  enviarDesprendible(
    idNomina: number,
    cuerpo: {
      fk_user: number;
      fromtype: string;
      subject: string;
      message: string;
      sendto?: string;
      sendtocc?: string;
    },
  ): Promise<RespuestaCorreoNomina> {
    return firstValueFrom(
      this.http.post<RespuestaCorreoNomina>(`${NOMINAS}/${idNomina}/desprendibles/correo`, cuerpo),
    );
  }

  // Provisiones
  async provisiones(
    anio: number,
    mes: number,
    q: ConsultaServidor,
  ): Promise<{ filas: ProvisionMes[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<ProvisionMes>>(`${BASE}/provisiones/consulta`, {
          year: anio,
          month: mes,
          ...q,
        }),
      ),
    );
  }
  estadisticasProvisiones(anio: number): Promise<EstadisticasProvisiones> {
    return firstValueFrom(
      this.http.get<EstadisticasProvisiones>(`${BASE}/provisiones/estadisticas`, {
        params: { year: String(anio) },
      }),
    );
  }
  detalleProvision(anio: number, mes: number, liquidacion: number): Promise<DetalleProvisionMes> {
    return firstValueFrom(
      this.http.get<DetalleProvisionMes>(`${BASE}/provisiones/detalle`, {
        params: { year: String(anio), month: String(mes), liquidacion: String(liquidacion) },
      }),
    );
  }
  async auditoriaProvisiones(): Promise<AuditoriaProvisionMes[]> {
    return (
      await firstValueFrom(
        this.http.get<{ meses: AuditoriaProvisionMes[] }>(`${BASE}/provisiones/auditoria`),
      )
    ).meses;
  }
  recalcularProvisionesMes(
    cuerpo: { year: number; month: number } | { todos: 1 },
  ): Promise<RecalculoProvisiones> {
    return firstValueFrom(
      this.http.post<RecalculoProvisiones>(`${BASE}/provisiones/recalcular`, cuerpo),
    );
  }
  recalcularProvision(id: number): Promise<{ msg: string; status: number }> {
    return firstValueFrom(
      this.http.post<{ msg: string; status: number }>(`${BASE}/provisiones/${id}/recalcular`, {}),
    );
  }
  pagoEntidades(anio: number, mes: number): Promise<PagoEntidadesMes> {
    return firstValueFrom(
      this.http.get<PagoEntidadesMes>(`${BASE}/provisiones/pago-entidades`, {
        params: { year: String(anio), month: String(mes) },
      }),
    );
  }
  pagarEntidad(
    cuerpo: {
      anio: number;
      mes: number;
      idTercero: number;
      valor: string;
      fecha: string;
      metodosPago: Array<{ idCuenta: number; valor: string }>;
    } & OpcionesPagoEntidad,
  ): Promise<RespuestaPagoEntidad> {
    return firstValueFrom(
      this.http.post<RespuestaPagoEntidad>(`${BASE}/provisiones/pago-entidades/pagar`, cuerpo),
    );
  }
  simularPagoEntidad(
    cuerpo: { anio: number; mes: number; idTercero: number; valor: string } & OpcionesPagoEntidad,
  ): Promise<RespuestaPagoEntidad> {
    return firstValueFrom(
      this.http.post<RespuestaPagoEntidad>(`${BASE}/provisiones/pago-entidades/simular`, cuerpo),
    );
  }
  cerrarDiferenciaEntidad(cuerpo: {
    anio: number;
    mes: number;
    idTercero: number;
    fecha: string;
    observacion: string;
    cuenta: string;
  }): Promise<RespuestaPagoEntidad> {
    return firstValueFrom(
      this.http.post<RespuestaPagoEntidad>(`${BASE}/provisiones/pago-entidades/cerrar`, cuerpo),
    );
  }
  propuestaPilaEntidades(anio: number, mes: number): Promise<PropuestaPilaEntidades> {
    return firstValueFrom(
      this.http.post<PropuestaPilaEntidades>(`${BASE}/provisiones/pago-entidades/pila`, { anio, mes }),
    );
  }
  cuentasPagoEntidades(filtro: string): Promise<Array<{ codigo: string; nombre: string; texto: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ codigo: string; nombre: string; texto: string }>>(
        `${BASE}/provisiones/pago-entidades/cuentas`,
        { params: { filtro } },
      ),
    );
  }
  anularPagoEntidad(idEgreso: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(
        `${BASE}/provisiones/pago-entidades/${idEgreso}/anular`,
        {},
      ),
    );
  }
  anularCierreEntidad(idNota: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(
        `${BASE}/provisiones/pago-entidades/cierre/${idNota}/anular`,
        {},
      ),
    );
  }
  revisarPila(anio: number, mes: number): Promise<RevisionPila> {
    return firstValueFrom(
      this.http.post<RevisionPila>(`${BASE}/provisiones/pila/revisar`, { year: anio, month: mes }),
    );
  }
  guardarConfigPila(cambios: {
    codigos: Record<number, string>;
    config: Partial<Record<keyof ConfigPila, string>>;
  }): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(`${BASE}/provisiones/pila/config`, cambios),
    );
  }
  certificado220(idUsuario: number, anio?: number): Promise<RespuestaCertificado220> {
    return firstValueFrom(
      this.http.get<RespuestaCertificado220>(`${BASE}/perfil/${idUsuario}/certificado220`, {
        params: anio ? { anio: String(anio) } : {},
      }),
    );
  }
  descargarCertificado220(
    idUsuario: number,
    cuerpo: { anio: number; numeroFormulario: string; casillas: Record<string, string> },
  ): Promise<void> {
    return descargarArchivo(this.http, `${BASE}/perfil/${idUsuario}/certificado220/pdf`, cuerpo);
  }
  nominaElectronica(anio: number, mes: number): Promise<PreviaNominaElectronica> {
    return firstValueFrom(
      this.http.get<PreviaNominaElectronica>(`${BASE}/electronica/previa`, {
        params: { anio: String(anio), mes: String(mes) },
      }),
    );
  }
  descargarXmlNominaElectronica(anio: number, mes: number, idUsuario: number): Promise<void> {
    return descargarArchivo(
      this.http,
      `${BASE}/electronica/xml?anio=${anio}&mes=${mes}&usuario=${idUsuario}`,
    );
  }
  descargarPila(anio: number, mes: number): Promise<void> {
    return descargarArchivo(
      this.http,
      `${BASE}/provisiones/pila/archivo?year=${anio}&month=${mes}`,
    );
  }
  consolidadoEntidades(anio: number): Promise<ConsolidadoEntidades> {
    return firstValueFrom(
      this.http.get<ConsolidadoEntidades>(`${BASE}/provisiones/pago-entidades/consolidado`, {
        params: { anio: String(anio) },
      }),
    );
  }

  // Vacaciones
  async empleadosVacaciones(
    q: ConsultaServidor,
  ): Promise<{ filas: EmpleadoVacaciones[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<EmpleadoVacaciones>>(`${BASE}/vacaciones/empleados`, q),
      ),
    );
  }
  async historialVacaciones(
    q: ConsultaServidor,
  ): Promise<{ filas: RegistroVacaciones[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<RegistroVacaciones>>(`${BASE}/vacaciones/historial`, q),
      ),
    );
  }
  async pendientesPagoVacaciones(
    q: ConsultaServidor,
  ): Promise<{ filas: VacacionPendientePago[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<VacacionPendientePago>>(
          `${BASE}/vacaciones/pendientes-pago`,
          q,
        ),
      ),
    );
  }
  async vacacionesEmpleado(idUsuario: number): Promise<RegistroVacaciones[]> {
    return (
      await firstValueFrom(
        this.http.get<PaginaNomina<RegistroVacaciones>>(`${BASE}/vacaciones/empleado/${idUsuario}`),
      )
    ).rowData;
  }
  registrarVacaciones(
    rows: Array<{
      fk_user: number;
      inicioVacaciones: string;
      dias: number;
      diasAnteriores: number;
      vacations_worked: boolean;
      /** Solicitud aprobada del Libro de vacaciones que queda liquidada con este registro. */
      fk_solicitud?: number | null;
    }>,
  ): Promise<{ status: number; message: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string }>(`${BASE}/vacaciones`, { rows }),
    );
  }
  eliminarVacacion(id: number): Promise<{ status: number; message: string }> {
    return firstValueFrom(
      this.http.delete<{ status: number; message: string }>(`${BASE}/vacaciones/${id}`),
    );
  }
  anticipoVacaciones(id: number, retencion: number): Promise<AnticipoVacacionesWeb> {
    return firstValueFrom(
      this.http.post<AnticipoVacacionesWeb>(`${BASE}/vacaciones/${id}/anticipo/liquidacion`, {
        retencion,
      }),
    );
  }
  estadisticasVacaciones(): Promise<EstadisticasVacaciones> {
    return firstValueFrom(this.http.get<EstadisticasVacaciones>(`${BASE}/vacaciones/estadisticas`));
  }

  // Primas de servicios
  primasPorRegistrar(
    year: number,
    semestre: number,
  ): Promise<{ rowData: PrimaPorRegistrar[]; count: number }> {
    return firstValueFrom(
      this.http.post<{ rowData: PrimaPorRegistrar[]; count: number }>(
        `${BASE}/primas/pendientes/consulta`,
        {
          year,
          semestre,
          desde: 0,
          cantidad: 500,
        },
      ),
    );
  }
  registrarPrimas(
    year: number,
    semestre: number,
    aData: Array<{ idUser: number; base?: string; annotation: string }>,
  ): Promise<{ status: number; message: string; registradas: number }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string; registradas: number }>(`${BASE}/primas`, {
        year,
        semestre,
        aData,
      }),
    );
  }
  eliminarPrimasSemestre(year: number, semestre: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(`${BASE}/primas/eliminar`, {
        year,
        semester: semestre,
      }),
    );
  }
  async primasPendientesEgreso(
    q: ConsultaServidor,
  ): Promise<{ filas: PrimaPendienteEgreso[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<PrimaPendienteEgreso>>(
          `${BASE}/primas/pendientes-egreso/consulta`,
          q,
        ),
      ),
    );
  }
  async historialPrimas(q: ConsultaServidor): Promise<{ filas: SemestrePrimas[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<SemestrePrimas>>(`${BASE}/primas/historial/consulta`, q),
      ),
    );
  }
  async anticiposPrima(
    year: number,
    semestre: number,
    q: ConsultaServidor,
  ): Promise<{ filas: AnticipoPrimaEmpleado[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<AnticipoPrimaEmpleado>>(`${BASE}/primas/anticipos/consulta`, {
          ...q,
          year,
          semestre,
        }),
      ),
    );
  }
  liquidarAnticipoPrima(pedido: {
    fkUser: number;
    fecha: string;
    valor: string;
    retencion: string;
    anio: number;
    semestre: number;
  }): Promise<LiquidacionAnticipoPrima> {
    return firstValueFrom(
      this.http.post<LiquidacionAnticipoPrima>(`${BASE}/primas/anticipos/liquidacion`, pedido),
    );
  }
  estadisticasPrimas(year: number, semestre: number): Promise<EstadisticasPrimas> {
    return firstValueFrom(
      this.http.get<EstadisticasPrimas>(`${BASE}/primas/estadisticas`, {
        params: { year: String(year), semestre: String(semestre) },
      }),
    );
  }

  // Cesantías e intereses
  cesantiasPorLiquidar(year: number): Promise<{ rowData: CesantiaPorLiquidar[]; count: number }> {
    return firstValueFrom(
      this.http.post<{ rowData: CesantiaPorLiquidar[]; count: number }>(
        `${BASE}/cesantias/por-liquidar`,
        {
          year,
          desde: 0,
          cantidad: 500,
        },
      ),
    );
  }
  calcularCesantia(year: number, idUser: number, base: string): Promise<CesantiaPorLiquidar> {
    return firstValueFrom(
      this.http.post<CesantiaPorLiquidar>(`${BASE}/cesantias/calcular`, { year, idUser, base }),
    );
  }
  registrarCesantias(
    year: number,
    aData: Array<{ idUser: number; base?: string }>,
  ): Promise<{ status: number; message: string; rows: number; omitidos: number[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string; rows: number; omitidos: number[] }>(
        `${BASE}/cesantias`,
        { year, aData },
      ),
    );
  }
  async historialCesantias(
    year: number,
    q: ConsultaServidor,
  ): Promise<{ filas: CesantiaRegistrada[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<CesantiaRegistrada>>(`${BASE}/cesantias/historial`, {
          ...q,
          year,
        }),
      ),
    );
  }
  async cesantiasPendientesEgreso(
    q: ConsultaServidor,
  ): Promise<{ filas: CesantiaPendienteEgreso[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<CesantiaPendienteEgreso>>(
          `${BASE}/cesantias/pendientes-egreso`,
          q,
        ),
      ),
    );
  }
  eliminarCesantias(idUsuario: number, anio: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.delete<{ status: number; msg: string }>(`${BASE}/cesantias/${idUsuario}/${anio}`),
    );
  }

  // Novedades
  async novedades(q: ConsultaServidor): Promise<{ filas: NovedadListado[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<NovedadListado>>(`${BASE}/novedades/listado`, q),
      ),
    );
  }
  async buscarEmpleadosNovedad(texto: string): Promise<EmpleadoNovedad[]> {
    const r = await firstValueFrom(
      this.http.post<PaginaNomina<EmpleadoNovedad>>(`${BASE}/novedades/usuarios`, {
        desde: 0,
        cantidad: 20,
        orden: { campo: 'fullname', descendente: false },
        filtros: [
          { campo: 'fullname', operador: 'contiene', valores: [texto] },
          { campo: 'statut', operador: 'igual', valores: [1] },
        ],
      }),
    );
    return r.rowData;
  }
  async tiposLicencia(idUsuario: number): Promise<TipoLicencia[]> {
    const r = await firstValueFrom(
      this.http.get<{ licencias: TipoLicencia[] }>(
        `${BASE}/novedades/empleado/${idUsuario}/licencias`,
      ),
    );
    return r.licencias;
  }
  /** Lo guardado de una novedad, de las listas del empleado. */
  async novedad(tipo: TipoNovedad, id: number, idUsuario: number): Promise<NovedadGuardada | null> {
    const dia = (v: unknown) => String(v ?? '').slice(0, 10);
    const base = {
      tipo,
      id,
      idUsuario,
      origen: 1,
      pagoCompleto: false,
      tipoLicencia: 0,
      concepto: '',
      remunerada: false,
      suspendida: false,
    };
    const ruta = `${BASE}/novedades/empleado/${idUsuario}`;
    if (tipo === 'incapacitar') {
      const r = await firstValueFrom(
        this.http.get<{ incapacidades: Array<Record<string, unknown>> }>(`${ruta}/incapacidades`),
      );
      const f = r.incapacidades.find((x) => Number(x['rowid']) === id);
      return f
        ? {
            ...base,
            inicio: dia(f['fechaInicio']),
            regreso: dia(f['fechaFin']),
            dias: Number(f['dias']),
            origen: Number(f['origen']) || 1,
            pagoCompleto: Number(f['pago_completo']) === 1,
          }
        : null;
    }
    if (tipo === 'licencia') {
      const r = await firstValueFrom(
        this.http.get<{ existencias: Array<Record<string, unknown>> }>(`${ruta}/licencias`),
      );
      const f = r.existencias.find((x) => Number(x['rowid']) === id);
      return f
        ? {
            ...base,
            inicio: dia(f['fecha_ida']),
            regreso: dia(f['fecha_vuelta']),
            dias: Number(f['dias_tomados']),
            tipoLicencia: Number(f['fk_object']),
          }
        : null;
    }
    const r = await firstValueFrom(
      this.http.get<{ existencias: Array<Record<string, unknown>> }>(`${ruta}/inasistencias`),
    );
    const f = r.existencias.find((x) => Number(x['rowid']) === id);
    return f
      ? {
          ...base,
          inicio: dia(f['fecha_inicio']),
          regreso: dia(f['fecha_fin']),
          dias: Number(f['dias']),
          concepto: String(f['concepto'] ?? ''),
          remunerada: Number(f['remunerado']) === 1,
          suspendida: Number(f['suspendido']) === 1,
        }
      : null;
  }
  async fechaRegresoNovedad(
    idUsuario: number,
    inicio: string,
    dias: number,
    excluir: boolean,
  ): Promise<string> {
    const r = await firstValueFrom(
      this.http.get<{ fecha_regreso: string }>(`${BASE}/novedades/fecha-regreso`, {
        params: { usuario_id: idUsuario, fecha_inicio: inicio, dias, excluir: excluir ? 1 : 0 },
      }),
    );
    return r.fecha_regreso;
  }
  guardarNovedad(f: FormularioNovedad): Promise<ResultadoNovedad> {
    return firstValueFrom(this.http.post<ResultadoNovedad>(`${BASE}/novedades`, f));
  }
  actualizarNovedad(
    tipo: TipoNovedad,
    id: number,
    f: FormularioNovedad,
  ): Promise<ResultadoNovedad> {
    return firstValueFrom(this.http.put<ResultadoNovedad>(`${BASE}/novedades/${tipo}/${id}`, f));
  }
  eliminarNovedad(tipo: TipoNovedad, id: number): Promise<ResultadoNovedad> {
    return firstValueFrom(this.http.delete<ResultadoNovedad>(`${BASE}/novedades/${tipo}/${id}`));
  }

  // Liquidación de contrato / retiro
  liquidacionRetiro(idUsuario: number, p: ParametrosRetiro): Promise<LiquidacionRetiro> {
    const params = Object.fromEntries(
      Object.entries(p).filter(([, v]) => v !== undefined && v !== ''),
    );
    return firstValueFrom(
      this.http.get<LiquidacionRetiro>(`${BASE}/liquidacion-contrato/${idUsuario}`, { params }),
    );
  }
  aprobarRetiro(
    idUsuario: number,
    cuerpo: ParametrosRetiro & { razon: string },
  ): Promise<{ status: string; message: string; liquidacion: LiquidacionRetiro }> {
    return firstValueFrom(
      this.http.post<{ status: string; message: string; liquidacion: LiquidacionRetiro }>(
        `${BASE}/liquidacion-contrato/${idUsuario}/aprobar`,
        cuerpo,
      ),
    );
  }
  reiniciarRetiro(idUsuario: number): Promise<{ status: number; message: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string }>(
        `${BASE}/liquidacion-contrato/${idUsuario}/reiniciar`,
        {},
      ),
    );
  }

  // Turnos rotativos: conceptos
  rolesTurnos(): Promise<RolTurnos[]> {
    return firstValueFrom(this.http.get<RolTurnos[]>(`${BASE}/turnos/roles`));
  }

  conceptosTurno(idRol: number | null): Promise<ConceptoTurno[]> {
    return firstValueFrom(
      this.http.post<ConceptoTurno[]>(`${BASE}/turnos/list-conceptos`, { fk_rol: idRol }),
    );
  }

  crearConceptoTurno(d: DatosConceptoTurno): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(`${BASE}/turnos/add-concepto`, d));
  }

  cambiarConceptoTurno(id: number, d: DatosConceptoTurno): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/update-concepto`, { ...d, id }),
    );
  }

  bajaConceptoTurno(id: number): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/delete-concepto`, { id }),
    );
  }

  // Turnos rotativos: cuadro del período
  semanasMesTurnos(anio: number, mes: number): Promise<SemanaMesTurnos[]> {
    return firstValueFrom(
      this.http.post<SemanaMesTurnos[]>(`${BASE}/turnos/semanas-mes`, { anio, mes }),
    );
  }

  /** Sin año ni mes abre el período actual. Con permiso de edición lo crea y completa F y novedades. */
  abrirPeriodoTurnos(p?: {
    anio: number;
    mes: number;
    subperiodo: number | null;
  }): Promise<PeriodoTurnos> {
    return firstValueFrom(this.http.post<PeriodoTurnos>(`${BASE}/turnos/abrir-periodo`, p ?? {}));
  }

  guardarTurno(idUsuario: number, fecha: string, idConcepto: number): Promise<{ id: number }> {
    return firstValueFrom(
      this.http.post<{ id: number }>(`${BASE}/turnos/guardar-asignacion`, {
        fk_user: idUsuario,
        fecha,
        fk_turno_tipo: idConcepto,
      }),
    );
  }

  quitarTurno(id: number): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/eliminar-asignacion`, { id }),
    );
  }

  historialCeldaTurno(idUsuario: number, fecha: string): Promise<CambioCeldaTurno[]> {
    return firstValueFrom(
      this.http.post<CambioCeldaTurno[]>(`${BASE}/turnos/historial-celda`, {
        fk_user: idUsuario,
        fecha,
      }),
    );
  }

  /** Sin horas (las dos vacías) quita las horas manuales del día. */
  horasManualesTurno(
    idUsuario: number,
    fecha: string,
    inicio: string,
    fin: string,
  ): Promise<{ success: true; cruces: CruceHorasExtra[] }> {
    return firstValueFrom(
      this.http.post<{ success: true; cruces: CruceHorasExtra[] }>(
        `${BASE}/turnos/actualizar-horas-manual`,
        { fk_user: idUsuario, fecha, hora_inicio: inicio, hora_fin: fin },
      ),
    );
  }

  vincularPeriodoTurnos(inicio: string, fin: string): Promise<{ vinculado: boolean }> {
    return firstValueFrom(
      this.http.post<{ vinculado: boolean }>(`${BASE}/turnos/toggle-vinculo`, {
        periodo_inicio: inicio,
        periodo_fin: fin,
      }),
    );
  }

  /** Quita los turnos del período (de un rol, o de todos con null) y vuelve a generar F y novedades. */
  limpiarPeriodoTurnos(
    inicio: string,
    fin: string,
    idRol: number | null,
  ): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/limpiar-periodo`, {
        periodo_inicio: inicio,
        periodo_fin: fin,
        fk_rol: idRol,
      }),
    );
  }

  // Turnos rotativos: fichaje y exceso semanal
  informeFichajeTurnos(inicio: string, fin: string): Promise<FilaFichajeTurnos[]> {
    return firstValueFrom(
      this.http.post<FilaFichajeTurnos[]>(`${BASE}/turnos/informe-fichaje`, { inicio, fin }),
    );
  }

  marcacionesDiaTurnos(idUsuario: number, fecha: string): Promise<MarcacionTurnos[]> {
    return firstValueFrom(
      this.http.post<MarcacionTurnos[]>(`${BASE}/turnos/marcaciones-dia`, {
        fk_user: idUsuario,
        fecha,
      }),
    );
  }

  /** El coordinador confirma que un día laborable sin marcación sí se trabajó. */
  confirmarSinFichajeTurno(id: number): Promise<{ status: 'ok' }> {
    return firstValueFrom(
      this.http.post<{ status: 'ok' }>(`${BASE}/turnos/confirmar-sin-fichaje`, { id }),
    );
  }

  excesoSemanaTurnos(
    idUsuario: number,
    inicio: string,
    fin: string,
  ): Promise<ExcesoEmpleadoTurnos> {
    return firstValueFrom(
      this.http.post<ExcesoEmpleadoTurnos>(`${BASE}/turnos/exceso-semana`, {
        fk_user: idUsuario,
        inicio,
        fin,
      }),
    );
  }

  /** Cuántas horas del exceso de la semana se pagan como extra (0: ninguna, queda registrado). */
  confirmarExcesoSemanaTurno(
    idUsuario: number,
    semana: string,
    horas: string,
    nota: string,
  ): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/confirmar-exceso-semana`, {
        fk_user: idUsuario,
        semana_inicio: semana,
        horas,
        nota,
      }),
    );
  }

  // Jornada horaria del empleado
  jornada(idUsuario: number): Promise<JornadaEmpleado> {
    return firstValueFrom(this.http.get<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}`));
  }

  agregarFranja(idUsuario: number, f: DatosFranja): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.post<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/franjas`, f),
    );
  }

  modificarFranja(idUsuario: number, idFranja: number, f: DatosFranja): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.put<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/franjas/${idFranja}`, f),
    );
  }

  eliminarFranja(idUsuario: number, idFranja: number): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.delete<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/franjas/${idFranja}`),
    );
  }

  asignarPerfilHorario(idUsuario: number, idPerfil: number | null): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.put<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/perfil-horario`, {
        profile_id: idPerfil,
      }),
    );
  }

  activarJornada(idUsuario: number, activa: boolean): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.put<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/activa`, { active: activa }),
    );
  }

  reiniciarJornada(idUsuario: number): Promise<JornadaEmpleado> {
    return firstValueFrom(
      this.http.post<JornadaEmpleado>(`${BASE}/jornada/${idUsuario}/reiniciar`, {}),
    );
  }

  // Horas extra (aprobación)
  horasExtra(
    vista: 'pendientes' | 'historial',
    inicio: string,
    fin: string,
  ): Promise<SolicitudHorasExtra[]> {
    const params: Record<string, string> = {};
    if (inicio) params['inicio'] = inicio;
    if (fin) params['fin'] = fin;
    return firstValueFrom(
      this.http.get<SolicitudHorasExtra[]>(`${BASE}/horas-extra/${vista}`, { params }),
    );
  }

  aprobarHorasExtra(id: number, horas: string, comentario: string): Promise<{ status: 'ok' }> {
    return firstValueFrom(
      this.http.put<{ status: 'ok' }>(`${BASE}/horas-extra/${id}/aprobar`, {
        horas_aprobadas: horas,
        comentario,
      }),
    );
  }

  rechazarHorasExtra(id: number, comentario: string): Promise<{ status: 'ok' }> {
    return firstValueFrom(
      this.http.put<{ status: 'ok' }>(`${BASE}/horas-extra/${id}/rechazar`, { comentario }),
    );
  }

  // Separar por centro de costo
  previaSeparacion(id: number): Promise<PlanSeparacionNomina> {
    return firstValueFrom(this.http.get<PlanSeparacionNomina>(`${NOMINAS}/${id}/separar-cc`));
  }
  separarPorCentroCosto(id: number): Promise<PlanSeparacionNomina> {
    return firstValueFrom(this.http.post<PlanSeparacionNomina>(`${NOMINAS}/${id}/separar-cc`, {}));
  }

  // Egreso de nómina
  /** Orquestador de pagos de Yeison (web/nomina/pagos): el neto lo recalcula el servidor. */
  pagarNomina(
    origen: OrigenPagoNomina,
    id: number,
    cuerpo: {
      fecha: string;
      medios: Array<{ idCuenta: number; valor: string }>;
      retencion?: string;
    },
  ): Promise<PagoNominaRegistrado> {
    return firstValueFrom(
      this.http.post<PagoNominaRegistrado>(`${BASE}/pagos/${origen}/${id}`, cuerpo),
    );
  }
  anularPagoNomina(
    origen: OrigenPagoNomina,
    id: number,
  ): Promise<{ refEgreso: string; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ refEgreso: string; mensaje: string }>(
        `${BASE}/pagos/${origen}/${id}/anular`,
        {},
      ),
    );
  }
  familiaEmpleado(idUsuario: number): Promise<FamiliaEmpleado> {
    return firstValueFrom(this.http.get<FamiliaEmpleado>(`${BASE}/familia/empleado/${idUsuario}`));
  }
  guardarFamilia(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; rowid: number; familia: FamiliaEmpleado['familia'] }> {
    return firstValueFrom(
      this.http.post<{ status: number; rowid: number; familia: FamiliaEmpleado['familia'] }>(
        `${BASE}/familia/guardar`,
        datos,
      ),
    );
  }
  eliminarFamilia(rowid: number): Promise<{ status: number; familia: FamiliaEmpleado['familia'] }> {
    return firstValueFrom(
      this.http.post<{ status: number; familia: FamiliaEmpleado['familia'] }>(
        `${BASE}/familia/eliminar`,
        { rowid },
      ),
    );
  }
  contactosFamilia(
    tipo: FiltroFamilia,
    retirados: boolean,
  ): Promise<{ filas: FilaContacto[]; sin_emergencia: number }> {
    return firstValueFrom(
      this.http.get<{ filas: FilaContacto[]; sin_emergencia: number }>(`${BASE}/familia/listado`, {
        params: { tipo, retirados: retirados ? '1' : '0' },
      }),
    );
  }
  // Dotación: configuración (solo administradores) y ficha del empleado
  configDotacion(): Promise<RespuestaConfigDotacion> {
    return firstValueFrom(this.http.get<RespuestaConfigDotacion>(`${DOTACION}/config`));
  }
  guardarConfigDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; config: ConfigDotacionWeb; proxima_fecha: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; config: ConfigDotacionWeb; proxima_fecha: string }>(
        `${DOTACION}/config/guardar`,
        datos,
      ),
    );
  }
  emisoresDotacion(): Promise<EmisorDotacion[]> {
    return firstValueFrom(this.http.get<EmisorDotacion[]>(`${DOTACION}/emisores`));
  }
  guardarEmisorDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; rowid: number; emisores: EmisorDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; rowid: number; emisores: EmisorDotacion[] }>(
        `${DOTACION}/emisores/guardar`,
        datos,
      ),
    );
  }
  eliminarEmisorDotacion(rowid: number): Promise<{ status: number; emisores: EmisorDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; emisores: EmisorDotacion[] }>(
        `${DOTACION}/emisores/eliminar`,
        { rowid },
      ),
    );
  }
  tercerosDotacion(q: string, id?: number): Promise<Opcion[]> {
    return firstValueFrom(
      this.http.get<Opcion[]>(`${DOTACION}/terceros`, {
        params: id ? { q, id: String(id) } : { q },
      }),
    );
  }
  productosDotacion(q: string): Promise<Opcion[]> {
    return firstValueFrom(this.http.get<Opcion[]>(`${DOTACION}/productos`, { params: { q } }));
  }
  elementosDotacion(): Promise<ElementoDotacion[]> {
    return firstValueFrom(this.http.get<ElementoDotacion[]>(`${DOTACION}/elementos`));
  }
  guardarElementoDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; rowid: number; elementos: ElementoDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; rowid: number; elementos: ElementoDotacion[] }>(
        `${DOTACION}/elementos/guardar`,
        datos,
      ),
    );
  }
  eliminarElementoDotacion(
    rowid: number,
  ): Promise<{ status: number; elementos: ElementoDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; elementos: ElementoDotacion[] }>(
        `${DOTACION}/elementos/eliminar`,
        { rowid },
      ),
    );
  }
  gruposDotacion(): Promise<GruposDotacion> {
    return firstValueFrom(this.http.get<GruposDotacion>(`${DOTACION}/grupos`));
  }
  guardarGrupoDotacion(
    datos: Record<string, unknown>,
  ): Promise<GruposDotacion & { status: number; rowid: number }> {
    return firstValueFrom(
      this.http.post<GruposDotacion & { status: number; rowid: number }>(
        `${DOTACION}/grupos/guardar`,
        datos,
      ),
    );
  }
  copiarGrupoDotacion(
    rowid: number,
    label: string,
  ): Promise<GruposDotacion & { status: number; rowid: number }> {
    return firstValueFrom(
      this.http.post<GruposDotacion & { status: number; rowid: number }>(
        `${DOTACION}/grupos/copiar`,
        { rowid, label },
      ),
    );
  }
  eliminarGrupoDotacion(rowid: number): Promise<GruposDotacion & { status: number }> {
    return firstValueFrom(
      this.http.post<GruposDotacion & { status: number }>(`${DOTACION}/grupos/eliminar`, {
        rowid,
      }),
    );
  }
  fichaDotacion(idUsuario: number): Promise<FichaDotacion> {
    return firstValueFrom(this.http.get<FichaDotacion>(`${DOTACION}/empleado/${idUsuario}`));
  }
  guardarFichaDotacion(datos: Record<string, unknown>): Promise<FichaDotacion> {
    return firstValueFrom(this.http.post<FichaDotacion>(`${DOTACION}/empleado/guardar`, datos));
  }

  // Dotación: entregas por periodo (nomina.dotacion.read / write)
  periodosDotacion(): Promise<InfoPeriodosDotacion> {
    return firstValueFrom(this.http.get<InfoPeriodosDotacion>(`${DOTACION}/periodos`));
  }
  abrirPeriodoDotacion(datos: {
    fecha_limite: string;
    label: string;
    valor_defecto: string;
  }): Promise<{ rowid: number; agregados: number; actualizados: number; quitados: number }> {
    return firstValueFrom(
      this.http.post<{ rowid: number; agregados: number; actualizados: number; quitados: number }>(
        `${DOTACION}/periodos/abrir`,
        datos,
      ),
    );
  }
  guardarPeriodoDotacion(datos: {
    rowid: number;
    label: string;
    valor_defecto: string;
    note: string;
  }): Promise<{ status: number }> {
    return firstValueFrom(
      this.http.post<{ status: number }>(`${DOTACION}/periodos/guardar`, datos),
    );
  }
  actualizarPeriodoDotacion(
    rowid: number,
  ): Promise<{ agregados: number; actualizados: number; quitados: number }> {
    return firstValueFrom(
      this.http.post<{ agregados: number; actualizados: number; quitados: number }>(
        `${DOTACION}/periodos/actualizar`,
        { rowid },
      ),
    );
  }
  estadoPeriodoDotacion(rowid: number, estado: 'ABIERTO' | 'CERRADO'): Promise<{ status: number }> {
    return firstValueFrom(
      this.http.post<{ status: number }>(`${DOTACION}/periodos/estado`, { rowid, estado }),
    );
  }
  eliminarPeriodoDotacion(rowid: number): Promise<{ status: number }> {
    return firstValueFrom(
      this.http.post<{ status: number }>(`${DOTACION}/periodos/eliminar`, { rowid }),
    );
  }
  entregasDotacion(
    periodo: number,
  ): Promise<{ periodo: PeriodoDotacion; entregas: EntregaDotacion[] }> {
    return firstValueFrom(
      this.http.get<{ periodo: PeriodoDotacion; entregas: EntregaDotacion[] }>(
        `${DOTACION}/periodos/${periodo}/entregas`,
      ),
    );
  }
  entregaDotacion(id: number): Promise<EntregaCompletaDotacion> {
    return firstValueFrom(this.http.get<EntregaCompletaDotacion>(`${DOTACION}/entregas/${id}`));
  }
  registrarEntregaDotacion(datos: Record<string, unknown>): Promise<EntregaCompletaDotacion> {
    return firstValueFrom(
      this.http.post<EntregaCompletaDotacion>(`${DOTACION}/entregas/registrar`, datos),
    );
  }
  registrarVariasDotacion(
    ids: number[],
    fecha_entrega: string,
  ): Promise<{ hechas: number; omitidas: Array<{ nombre: string; motivo: string }> }> {
    return firstValueFrom(
      this.http.post<{ hechas: number; omitidas: Array<{ nombre: string; motivo: string }> }>(
        `${DOTACION}/entregas/registrar-varias`,
        { ids, fecha_entrega },
      ),
    );
  }
  inventarioEntregaDotacion(
    rowid: number,
    fk_entrepot: number,
    tallas: Record<string, string>,
  ): Promise<InventarioEntregaDotacion> {
    return firstValueFrom(
      this.http.post<InventarioEntregaDotacion>(`${DOTACION}/entregas/inventario`, {
        rowid,
        fk_entrepot,
        tallas,
      }),
    );
  }
  devolucionesDotacion(idEntrega: number): Promise<DevolucionDotacion[]> {
    return firstValueFrom(
      this.http.get<DevolucionDotacion[]>(`${DOTACION}/entregas/${idEntrega}/devoluciones`),
    );
  }
  registrarDevolucionDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }>(
        `${DOTACION}/entregas/devolucion`,
        datos,
      ),
    );
  }
  anularDevolucionDotacion(
    rowid: number,
  ): Promise<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }>(
        `${DOTACION}/devoluciones/anular`,
        { rowid },
      ),
    );
  }
  subirActaFirmadaDotacion(
    rowid: number,
    nombre: string,
    base64: string,
  ): Promise<EntregaCompletaDotacion> {
    return firstValueFrom(
      this.http.post<EntregaCompletaDotacion>(`${DOTACION}/entregas/acta-firmada`, {
        rowid,
        nombre,
        base64,
      }),
    );
  }
  /** Acta generada en Dolibarr (`acta`) o la firmada que se subió (`firmada`). */
  descargarActaDotacion(idEntrega: number, cual: 'acta' | 'firmada'): Promise<void> {
    return descargarArchivo(this.http, `${DOTACION}/entregas/${idEntrega}/archivo?cual=${cual}`);
  }
  pazYSalvoDotacion(idUsuario: number, hasta?: string): Promise<PazYSalvoDotacion> {
    return firstValueFrom(
      this.http.get<PazYSalvoDotacion>(`${DOTACION}/empleado/${idUsuario}/paz-y-salvo`, {
        params: hasta ? { hasta } : {},
      }),
    );
  }
  bancosEgreso(): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string }>>(`${NOMINAS}/egresos/bancos`),
    );
  }
  pagarEmpleado(cuerpo: {
    idFila: number;
    fecha: string;
    metodosPago: Array<{ idCuenta: number; valor: string }>;
  }): Promise<{ status: number; msg: string; idEgreso?: number; ref?: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string; idEgreso?: number; ref?: string }>(
        `${NOMINAS}/egresos`,
        cuerpo,
      ),
    );
  }
  anularEgresosNomina(id: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(`${NOMINAS}/${id}/egresos/anular`, {}),
    );
  }

  // Validar y contabilizar
  validarNomina(idNomina: number, simular: boolean): Promise<ResultadoValidarNomina> {
    return firstValueFrom(
      this.http.post<ResultadoValidarNomina>(`${NOMINAS}/${idNomina}/validar`, { simular }),
    );
  }
  revertirNomina(idNomina: number): Promise<{ status: 0 | 1; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: 0 | 1; msg: string }>(`${NOMINAS}/${idNomina}/revertir`, {}),
    );
  }
}

function sinBloqueo({ bloqueo: _b, ...a }: Asignacion): Omit<Asignacion, 'bloqueo'> {
  return a;
}
