import { EgresosNominaRepositorio } from './egresos/egresos-nomina.repositorio.js';
import { EgresosNominaService } from './egresos/egresos-nomina.service.js';
import { SepararCentroCostoRepositorio } from './liquidacion/separar-centro-costo.repositorio.js';
import { SepararCentroCostoService } from './liquidacion/separar-centro-costo.service.js';
import { AsientoNominaRepositorio } from './contabilidad/asiento-nomina.repositorio.js';
import { ContabilizarNominaService } from './contabilidad/contabilizar-nomina.service.js';
import { CorreoNominaRepositorio } from './documentos/correo-nomina.repositorio.js';
import { CorreoNominaService } from './documentos/correo-nomina.service.js';
import { DocumentosNominaRepositorio } from './documentos/documentos-nomina.repositorio.js';
import { DocumentosNominaService } from './documentos/documentos-nomina.service.js';
import { LiquidadorService } from './liquidador/liquidador.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { CorreoModule } from '@erp/domain/correo';
import { ComprasModule, MotorEgresosModule } from '@erp/domain/compras';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { DocumentosModule } from '@erp/domain/documentos';
import { InformesModule } from '@erp/domain/informes';
import { InventarioModule } from '@erp/domain/inventario';
import { BaseNominaRepositorio } from './comun/base-nomina.repositorio.js';
import { ParametrosNominaService } from './comun/parametros-nomina.service.js';
import { LiquidacionContratoRepositorio } from './liquidacion-contrato/liquidacion-contrato.repositorio.js';
import { LiquidacionContratoService } from './liquidacion-contrato/liquidacion-contrato.service.js';
import { PagosEntidadesRepositorio } from './provisiones/pagos-entidades.repositorio.js';
import { ProvisionesCalculoService } from './provisiones/provisiones-calculo.service.js';
import { ProvisionesConsultaService } from './provisiones/provisiones-consulta.service.js';
import { ProvisionesEntidadesService } from './provisiones/provisiones-entidades.service.js';
import { ProvisionesRepositorio } from './provisiones/provisiones.repositorio.js';
import { PagosEntidadesCierreService } from './provisiones/pagos-entidades-cierre.service.js';
import { PagosEntidadesCuentasService } from './provisiones/pagos-entidades-cuentas.service.js';
import { PagosEntidadesPilaService } from './provisiones/pagos-entidades-pila.service.js';
import { PagosEntidadesService } from './provisiones/pagos-entidades.service.js';
import { ProvisionesService } from './provisiones/provisiones.service.js';
import { Certificado220Repositorio } from './certificado220/certificado220.repositorio.js';
import { Certificado220Service } from './certificado220/certificado220.service.js';
import { NominaElectronicaRepositorio } from './electronica/nomina-electronica.repositorio.js';
import { NominaElectronicaService } from './electronica/nomina-electronica.service.js';
import { PilaRepositorio } from './pila/pila.repositorio.js';
import { PilaService } from './pila/pila.service.js';
import { PrimasRepositorio } from './primas/primas.repositorio.js';
import { PrimasService } from './primas/primas.service.js';
import { VacacionesAnticipoRepositorio } from './vacaciones/vacaciones-anticipo.repositorio.js';
import { VacacionesRegistrosRepositorio } from './vacaciones/vacaciones-registros.repositorio.js';
import { VacacionesRepositorio } from './vacaciones/vacaciones.repositorio.js';
import { VacacionesService } from './vacaciones/vacaciones.service.js';
import { LibroVacacionesService } from './libro-vacaciones/libro-vacaciones.service.js';
import { SolicitudesVacacionesRepositorio } from './libro-vacaciones/solicitudes-vacaciones.repositorio.js';
import { CesantiasRepositorio } from './cesantias/cesantias.repositorio.js';
import { CesantiasService } from './cesantias/cesantias.service.js';
import { ConceptosRepositorio } from './conceptos/conceptos.repositorio.js';
import { ConceptosService } from './conceptos/conceptos.service.js';
import { DesprendiblesRepositorio } from './desprendibles/desprendibles.repositorio.js';
import { DesprendiblesService } from './desprendibles/desprendibles.service.js';
import { ExportacionesNominaService } from './exportaciones/exportaciones.service.js';
import { ActasDotacionArchivos } from './dotacion/actas-dotacion.archivos.js';
import { AvisosDotacion } from './dotacion/avisos-dotacion.js';
import { DotacionEntregasRepositorio } from './dotacion/dotacion-entregas.repositorio.js';
import { DotacionEntregasService } from './dotacion/dotacion-entregas.service.js';
import { DotacionRepositorio } from './dotacion/dotacion.repositorio.js';
import { DotacionService } from './dotacion/dotacion.service.js';
import { InventarioDotacion } from './dotacion/inventario-dotacion.js';
import { FamiliaRepositorio } from './familia/familia.repositorio.js';
import { FamiliaService } from './familia/familia.service.js';
import {
  PROVEEDORES_CONFIGURACION_NOMINA,
  SERVICIOS_CONFIGURACION_NOMINA,
} from './configuracion/index.js';
import { HorasExtraRepositorio } from './horas-extra/horas-extra.repositorio.js';
import { HorasExtraService } from './horas-extra/horas-extra.service.js';
import { JornadaRepositorio } from './jornada/jornada.repositorio.js';
import { JornadaService } from './jornada/jornada.service.js';
import { LiquidacionConsultasRepositorio } from './liquidacion/liquidacion-consultas.repositorio.js';
import { LiquidacionDetalleRepositorio } from './liquidacion/liquidacion-detalle.repositorio.js';
import { LiquidacionRepositorio } from './liquidacion/liquidacion.repositorio.js';
import { NominasConsultasService } from './liquidacion/nominas-consultas.service.js';
import { NominasService } from './liquidacion/nominas.service.js';
import { RecalculoProvisionNomina } from './liquidacion/recalculo-provision.js';
import { LiquidacionDatosRepositorio } from './liquidacion-datos/liquidacion-datos.repositorio.js';
import { LiquidacionDatosBorradorService } from './liquidacion-datos/liquidacion-datos-borrador.service.js';
import { LiquidacionDatosPeriodoService } from './liquidacion-datos/liquidacion-datos-periodo.service.js';
import { LiquidacionDatosRecurrentesService } from './liquidacion-datos/liquidacion-datos-recurrentes.service.js';
import { LiquidacionDatosService } from './liquidacion-datos/liquidacion-datos.service.js';
import { OrigenAnticipoVacaciones } from './pagos/origen-anticipo-vacaciones.js';
import { OrigenCesantiasFondo } from './pagos/origen-cesantias-fondo.js';
import { OrigenPrima } from './pagos/origen-prima.js';
import { PagosNominaRepositorio } from './pagos/pagos-nomina.repositorio.js';
import { PagosNominaService } from './pagos/pagos-nomina.service.js';
import { NovedadesRepositorio } from './novedades/novedades.repositorio.js';
import { NovedadesService } from './novedades/novedades.service.js';
import { SoportesNovedadService } from './novedades/soportes-novedad.js';
import { AuditoriaUsuarioNominaRepositorio } from './perfil/auditoria-usuario-nomina.repositorio.js';
import { AuditoriaUsuarioNominaService } from './perfil/auditoria-usuario-nomina.service.js';
import { CuentaPagoEmpleadoRepositorio } from './perfil/cuenta-pago-empleado.repositorio.js';
import { CuentaPagoEmpleadoService } from './perfil/cuenta-pago-empleado.service.js';
import { CuentasUsuarioRepositorio } from './perfil/cuentas-usuario.repositorio.js';
import { CuentasUsuarioService } from './perfil/cuentas-usuario.service.js';
import { PerfilNominaRepositorio } from './perfil/perfil-nomina.repositorio.js';
import { PerfilNominaService } from './perfil/perfil-nomina.service.js';
import { CalculoTurnosService } from './turnos/calculo-turnos.service.js';
import { TurnosAsignacionRepositorio } from './turnos/turnos-asignacion.repositorio.js';
import { TurnosCatalogoService } from './turnos/turnos-catalogo.service.js';
import { TurnosCeldasService } from './turnos/turnos-celdas.service.js';
import { TurnosFichajeService } from './turnos/turnos-fichaje.service.js';
import { TurnosPeriodoRepositorio } from './turnos/turnos-periodo.repositorio.js';
import { TurnosPeriodoService } from './turnos/turnos-periodo.service.js';
import { TurnosRepositorio } from './turnos/turnos.repositorio.js';
import { TurnosService } from './turnos/turnos.service.js';

/** Base común: festivos, tablas opcionales, jornada, novedades del período, parámetros y grupo. */
const COMUN = [BaseNominaRepositorio, ParametrosNominaService];

/** Etapa 1: perfil de nómina del usuario y cuentas bancarias. */
const PERFIL = [
  AuditoriaUsuarioNominaRepositorio,
  AuditoriaUsuarioNominaService,
  PerfilNominaRepositorio,
  PerfilNominaService,
  CuentasUsuarioRepositorio,
  CuentasUsuarioService,
  CuentaPagoEmpleadoRepositorio,
  CuentaPagoEmpleadoService,
];

/** Etapa 2: jornada horaria, aprobación de horas extra, turnos rotativos y novedades. */
const ASISTENCIA = [
  JornadaRepositorio,
  JornadaService,
  HorasExtraRepositorio,
  HorasExtraService,
  TurnosRepositorio,
  TurnosAsignacionRepositorio,
  TurnosPeriodoRepositorio,
  CalculoTurnosService,
  TurnosCatalogoService,
  TurnosPeriodoService,
  TurnosCeldasService,
  TurnosFichajeService,
  TurnosService,
  NovedadesRepositorio,
  SoportesNovedadService,
  NovedadesService,
];

/** Etapa 4: datos de la pantalla de liquidación, guardar y gestionar nóminas, conceptos. */
const LIQUIDACION = [
  LiquidacionDatosRepositorio,
  LiquidacionDatosRecurrentesService,
  LiquidacionDatosBorradorService,
  LiquidacionDatosPeriodoService,
  LiquidacionDatosService,
  LiquidacionRepositorio,
  LiquidacionDetalleRepositorio,
  LiquidacionConsultasRepositorio,
  RecalculoProvisionNomina,
  NominasService,
  NominasConsultasService,
  ConceptosRepositorio,
  ConceptosService,
  LiquidadorService,
  DocumentosNominaRepositorio,
  DocumentosNominaService,
  CorreoNominaRepositorio,
  CorreoNominaService,
  AsientoNominaRepositorio,
  ContabilizarNominaService,
  SepararCentroCostoRepositorio,
  SepararCentroCostoService,
  EgresosNominaRepositorio,
  EgresosNominaService,
];

/** Etapa 4: prestaciones sociales (fórmulas en ./prestaciones). */
const PRESTACIONES = [
  CesantiasRepositorio,
  CesantiasService,
  VacacionesRepositorio,
  VacacionesRegistrosRepositorio,
  VacacionesAnticipoRepositorio,
  VacacionesService,
  SolicitudesVacacionesRepositorio,
  LibroVacacionesService,
  PrimasRepositorio,
  PrimasService,
  LiquidacionContratoRepositorio,
  LiquidacionContratoService,
  ProvisionesRepositorio,
  PagosEntidadesRepositorio,
  ProvisionesCalculoService,
  ProvisionesEntidadesService,
  ProvisionesConsultaService,
  ProvisionesService,
  PagosEntidadesCuentasService,
  PagosEntidadesCierreService,
  PagosEntidadesPilaService,
  PagosEntidadesService,
];

/** Etapa 5: planilla PILA, certificado de ingresos y retenciones (220) y nómina electrónica. */
const SEGURIDAD_SOCIAL = [
  PilaRepositorio,
  PilaService,
  Certificado220Repositorio,
  Certificado220Service,
  NominaElectronicaRepositorio,
  NominaElectronicaService,
];

/**
 * Etapa 3: desprendible de pago (PDF, ZIP, correo y documentos de la fila del empleado) y
 * exportaciones del listado de nómina (Excel, PDF, ZIP y unión de nóminas).
 */
const SALIDAS = [DesprendiblesRepositorio, DesprendiblesService, ExportacionesNominaService];

/** Datos del empleado: familia (contactos de emergencia, hijos y referencias) y dotación. */
const EMPLEADO = [
  FamiliaRepositorio,
  FamiliaService,
  DotacionRepositorio,
  DotacionEntregasRepositorio,
  InventarioDotacion,
  AvisosDotacion,
  ActasDotacionArchivos,
  DotacionService,
  DotacionEntregasService,
];

/**
 * Orquestador único de pagos de nómina (docs/nomina-pagos.md): todo egreso de nómina pasa por
 * PagosNominaService, con el motor de egresos (MotorEgresosModule) y las notas generadas.
 */
const PAGOS = [
  PagosNominaRepositorio,
  OrigenAnticipoVacaciones,
  OrigenCesantiasFondo,
  OrigenPrima,
  PagosNominaService,
];

/**
 * Dominio nómina: reemplaza custom/nomina de Dolibarr por etapas (docs/nomina.md). Etapa 1: perfil
 * de nómina del usuario, cuentas bancarias, configuración y valores anuales. Etapa 2: jornada,
 * horas extra, turnos y novedades. Etapa 3: desprendibles y exportaciones. Etapa 4: liquidación. Pagos: orquestador único de egresos de nómina. Todos los bloques se
 * apoyan en la base común (./comun).
 */
@Module({
  imports: [
    AuthModule,
    ComprasModule,
    ConfiguracionModule,
    ContabilidadModule,
    CorreoModule,
    DocumentosModule,
    InformesModule,
    InventarioModule,
    MotorEgresosModule,
  ],
  providers: [
    ...COMUN,
    ...PERFIL,
    ...PROVEEDORES_CONFIGURACION_NOMINA,
    ...ASISTENCIA,
    ...LIQUIDACION,
    ...PRESTACIONES,
    ...SEGURIDAD_SOCIAL,
    ...SALIDAS,
    ...PAGOS,
    ...EMPLEADO,
  ],
  exports: [
    LiquidadorService,
    ContabilizarNominaService,
    SepararCentroCostoService,
    EgresosNominaService,
    DocumentosNominaService,
    CorreoNominaService,
    PerfilNominaService,
    CuentasUsuarioService,
    CuentaPagoEmpleadoService,
    ...SERVICIOS_CONFIGURACION_NOMINA,
    JornadaService,
    HorasExtraService,
    TurnosService,
    CalculoTurnosService,
    NovedadesService,
    LiquidacionDatosService,
    NominasService,
    NominasConsultasService,
    ConceptosService,
    CesantiasService,
    VacacionesService,
    LibroVacacionesService,
    PrimasService,
    LiquidacionContratoService,
    ProvisionesService,
    PagosEntidadesService,
    PilaService,
    Certificado220Service,
    NominaElectronicaService,
    DesprendiblesService,
    ExportacionesNominaService,
    PagosNominaService,
    FamiliaService,
    DotacionService,
    DotacionEntregasService,
  ],
})
export class NominaModule {}
