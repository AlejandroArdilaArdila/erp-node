/** API pública del dominio nómina. */
export { NominaModule } from './nomina.module.js';
// Perfil de nómina y cuentas bancarias del usuario (perfil_nomina.php, user_bank.php).
export {
  type CiudadIca,
  type PerfilNomina,
  PerfilNominaService,
} from './perfil/perfil-nomina.service.js';
export {
  CuentasUsuarioService,
  type TienePermisoNomina,
} from './perfil/cuentas-usuario.service.js';
export type {
  LibranzaPerfil,
  LiquidacionPerfil,
  OpcionLista,
} from './perfil/perfil-nomina.repositorio.js';
export type { BancoAch, CuentaUsuario } from './perfil/cuentas-usuario.repositorio.js';
// Cuenta de pago del empleado: punto único (su cuenta de RRHH y Banco).
export { CuentaPagoEmpleadoService } from './perfil/cuenta-pago-empleado.service.js';
export {
  type CuentaPagoEmpleado,
  type OrigenCuentaPago,
  type TipoCuentaAch,
  tipoCuentaClasico,
} from './perfil/cuenta-pago-empleado.js';
// Configuración de nómina, ajustes del módulo y valores anuales (configuracion.php, admin/setup.php,
// diccionario Nomina Año Fiscal).
export {
  type BonoAsignado,
  type ConceptoNomina,
  type CuentasEmpleadoNomina,
  type CuentasRol,
  type DeduccionAsignada,
  type EmpleadoConCuenta,
  type EmpleadoNomina,
  type EntidadSeguridadSocial,
  NominaAjustesService,
  NominaConfiguracionService,
  NominaValoresAnualesService,
  type PantallaAjustes,
  type PantallaEmpleados,
  type RolNomina,
  SECCIONES_AJUSTES,
  type ValoresAnio,
} from './configuracion/index.js';
// Etapa 2: jornada horaria (api_jornada) y aprobación de horas extra (api_aprobacionhoras).
export { type JornadaCompleta, JornadaService } from './jornada/jornada.service.js';
export { HorasExtraService, type SolicitudHorasExtra } from './horas-extra/horas-extra.service.js';
export {
  type EmpleadoNovedades,
  NovedadesService,
  type ResultadoNovedad,
} from './novedades/novedades.service.js';
// Etapa 4: conceptos de la liquidación (bonos, deducciones, libranzas, catálogos de retención).
export {
  type BonoUsuario,
  ConceptosService,
  type ListaDeducciones,
  type RecurrentesEmpleado,
} from './conceptos/conceptos.service.js';
export type { BonoVigente, DeduccionVigente } from './conceptos/conceptos.js';
// Etapa 4: datos que carga la pantalla de liquidación (liquidador_list.php + nomina2.js).
export {
  type FilaGrilla,
  LiquidacionDatosService,
  type PantallaLiquidador,
} from './liquidacion-datos/liquidacion-datos.service.js';
// Etapa 2: turnos rotativos (api_turnos / nomina_turnos).
export * from './turnos/index.js';
// Etapa 4: guardar y gestionar nóminas (setNewPayroll, listNominas, detalleNomina...).
export { NominasService, type RespuestaGuardarNomina } from './liquidacion/nominas.service.js';
export {
  NominasConsultasService,
  type PaginaNomina,
} from './liquidacion/nominas-consultas.service.js';
// Reglas puras: prestaciones sociales y provisiones (docs/nomina-reglas-prestaciones.md) y
// horas extra y recargos (docs/nomina-reglas-horas-extra.md).
export * as prestaciones from './prestaciones/index.js';
export * as recargos from './recargos/index.js';
// Cálculo de la liquidación por empleado (lo que hacía nomina2.js en el navegador).
export * as calculo from './calculo/index.js';
// Documentos de una liquidación: Excel, PDF, desprendibles y su ZIP.
export {
  type ArchivoNomina,
  DocumentosNominaService,
} from './documentos/documentos-nomina.service.js';
export { CorreoNominaService } from './documentos/correo-nomina.service.js';
// Validar y contabilizar una liquidación (asiento doc_type 'nomina') y revertirlo.
export {
  ContabilizarNominaService,
  type ResultadoRevertirNomina,
  type ResultadoValidarNomina,
} from './contabilidad/contabilizar-nomina.service.js';
export type { ErrorAsiento } from './contabilidad/asiento-nomina.js';
export {
  type PreviaSeparacion,
  type ResultadoSeparacion,
  SepararCentroCostoService,
} from './liquidacion/separar-centro-costo.service.js';
// Egreso de nómina (pagar a cada empleado) y anular los egresos de una liquidación.
export {
  EgresosNominaService,
  type ResultadoEgresoNomina,
} from './egresos/egresos-nomina.service.js';
// N3d: el liquidador en el servidor (calcula la nómina del período sin el navegador).
export {
  CAMPOS_MANUALES,
  type EntradaCalculo,
  type FilaCalculada,
  type LiquidacionAbierta,
  LiquidadorService,
  type ManualEmpleado,
  type ResultadoCalculo,
} from './liquidador/liquidador.service.js';
// Etapa 4: cesantías e intereses de cesantías.
export {
  CesantiasService,
  type FilaCesantias,
  type FilaHistorialCesantias,
  type FilaPendienteEgreso,
} from './cesantias/cesantias.service.js';
// Etapa 4: vacaciones.
export {
  type AnticipoVacaciones,
  type EmpleadoVacacionesGrilla,
  VacacionesService,
} from './vacaciones/vacaciones.service.js';
// Libro de vacaciones: solicitudes, aprobación y calendario del equipo.
export {
  LibroVacacionesService,
  PERMISO_APROBAR_VACACIONES,
  type SolicitudVista,
} from './libro-vacaciones/libro-vacaciones.service.js';
// Etapa 4: primas de servicios.
export { type PrimaCausada, type PrimaPendiente, PrimasService } from './primas/primas.service.js';
// Etapa 4: liquidación de contrato (retiro del empleado).
export {
  type AprobacionLiquidacion,
  LiquidacionContratoService,
} from './liquidacion-contrato/liquidacion-contrato.service.js';
export type { ResultadoLiquidacion } from './liquidacion-contrato/liquidacion-contrato.js';
// Etapa 4: provisiones de prestaciones y aportes.
export { ProvisionesService } from './provisiones/provisiones.service.js';
export type { ResultadoRecalculo } from './provisiones/provisiones.tipos.js';
export { PagosEntidadesService } from './provisiones/pagos-entidades.service.js';
export type { ResultadoPagoEntidad } from './provisiones/provisiones.tipos.js';
// Etapa 5: planilla PILA.
export {
  type ArchivoCertificado220,
  Certificado220Service,
  type DatosCertificado220,
  type RespuestaCertificado220,
} from './certificado220/certificado220.service.js';
export { type ConfigPilaRespuesta, type EntidadMesPila, PilaService } from './pila/pila.service.js';
export type { ResultadoPila } from './pila/pila.js';
export {
  NominaElectronicaService,
  type PreviaNominaElectronica,
} from './electronica/nomina-electronica.service.js';
export type { FilaDocumentoNe } from './electronica/nomina-electronica.js';
// Etapa 3: desprendible de pago (getPdfPayroll, exportDesprendibles, exportZipEmpleados, correo).
export {
  DesprendiblesService,
  type EnvioDesprendible,
} from './desprendibles/desprendibles.service.js';
export type { ContenidoDesprendible, EmpleadoCorreo } from './desprendibles/desprendible.js';
// Etapa 3: exportaciones del listado de nómina (exportXlsx, exportPdf, exportZipNominas, exportMergeNominas).
export { ExportacionesNominaService } from './exportaciones/exportaciones.service.js';
// Orquestador único de pagos de nómina (docs/nomina-pagos.md), fase 1: anticipo de vacaciones y
// cesantías al fondo.
export {
  MENSAJE_PERIODO_CERRADO,
  type PagoNominaAnulado,
  type PagoNominaRegistrado,
  PagosNominaService,
} from './pagos/pagos-nomina.service.js';
export { ORIGENES_PAGO, type OrigenPago } from './pagos/pagos-nomina.js';
// Familia del empleado: contactos de emergencia, hijos y referencias (api_familia).
export { FamiliaService, MENSAJE_FAMILIA_SIN_TABLA } from './familia/familia.service.js';
export type { FamiliaPorTipo, PersonaFamilia } from './familia/familia.js';
// Dotación: configuración, entregas por periodo, devoluciones, acta y paz y salvo (api_dotacion).
export { DotacionService, MENSAJE_DOTACION_SIN_TABLAS } from './dotacion/dotacion.service.js';
export { DotacionEntregasService } from './dotacion/dotacion-entregas.service.js';
export { DeduccionesProgramadasModule } from './deducciones-programadas/deducciones-programadas.module.js';
export {
  type CuotaProgramada,
  DeduccionesProgramadasService,
  type EstadoDeduccion,
  periodosDeNomina,
} from './deducciones-programadas/deducciones-programadas.service.js';
