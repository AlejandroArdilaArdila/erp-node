import { LiquidadorService } from './liquidador/liquidador.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { MotorEgresosModule } from '@erp/domain/compras';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { DocumentosModule } from '@erp/domain/documentos';
import { InformesModule } from '@erp/domain/informes';
import { InventarioModule } from '@erp/domain/inventario';
import { BaseNominaRepositorio } from './comun/base-nomina.repositorio.js';
import { ParametrosNominaService } from './comun/parametros-nomina.service.js';
import { LiquidacionContratoRepositorio } from './liquidacion-contrato/liquidacion-contrato.repositorio.js';
import { LiquidacionContratoService } from './liquidacion-contrato/liquidacion-contrato.service.js';
import { ProvisionesRepositorio } from './provisiones/provisiones.repositorio.js';
import { ProvisionesService } from './provisiones/provisiones.service.js';
import { PrimasRepositorio } from './primas/primas.repositorio.js';
import { PrimasService } from './primas/primas.service.js';
import { VacacionesRepositorio } from './vacaciones/vacaciones.repositorio.js';
import { VacacionesService } from './vacaciones/vacaciones.service.js';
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
import { LiquidacionRepositorio } from './liquidacion/liquidacion.repositorio.js';
import { NominasConsultasService } from './liquidacion/nominas-consultas.service.js';
import { NominasService } from './liquidacion/nominas.service.js';
import { RecalculoProvisionNomina } from './liquidacion/recalculo-provision.js';
import { LiquidacionDatosRepositorio } from './liquidacion-datos/liquidacion-datos.repositorio.js';
import { LiquidacionDatosService } from './liquidacion-datos/liquidacion-datos.service.js';
import { OrigenAnticipoVacaciones } from './pagos/origen-anticipo-vacaciones.js';
import { OrigenCesantiasFondo } from './pagos/origen-cesantias-fondo.js';
import { PagosNominaRepositorio } from './pagos/pagos-nomina.repositorio.js';
import { PagosNominaService } from './pagos/pagos-nomina.service.js';
import { NovedadesRepositorio } from './novedades/novedades.repositorio.js';
import { NovedadesService } from './novedades/novedades.service.js';
import { SoportesNovedadService } from './novedades/soportes-novedad.js';
import { AuditoriaUsuarioNominaRepositorio } from './perfil/auditoria-usuario-nomina.repositorio.js';
import { AuditoriaUsuarioNominaService } from './perfil/auditoria-usuario-nomina.service.js';
import { CuentasUsuarioRepositorio } from './perfil/cuentas-usuario.repositorio.js';
import { CuentasUsuarioService } from './perfil/cuentas-usuario.service.js';
import { PerfilNominaRepositorio } from './perfil/perfil-nomina.repositorio.js';
import { PerfilNominaService } from './perfil/perfil-nomina.service.js';
import { CalculoTurnosService } from './turnos/calculo-turnos.service.js';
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
];

/** Etapa 2: jornada horaria, aprobación de horas extra, turnos rotativos y novedades. */
const ASISTENCIA = [
  JornadaRepositorio,
  JornadaService,
  HorasExtraRepositorio,
  HorasExtraService,
  TurnosRepositorio,
  CalculoTurnosService,
  TurnosService,
  NovedadesRepositorio,
  SoportesNovedadService,
  NovedadesService,
];

/** Etapa 4: datos de la pantalla de liquidación, guardar y gestionar nóminas, conceptos. */
const LIQUIDACION = [
  LiquidacionDatosRepositorio,
  LiquidacionDatosService,
  LiquidacionRepositorio,
  RecalculoProvisionNomina,
  NominasService,
  NominasConsultasService,
  ConceptosRepositorio,
  ConceptosService,
  LiquidadorService,
];

/** Etapa 4: prestaciones sociales (fórmulas en ./prestaciones). */
const PRESTACIONES = [
  CesantiasRepositorio,
  CesantiasService,
  VacacionesRepositorio,
  VacacionesService,
  PrimasRepositorio,
  PrimasService,
  LiquidacionContratoRepositorio,
  LiquidacionContratoService,
  ProvisionesRepositorio,
  ProvisionesService,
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
    ConfiguracionModule,
    ContabilidadModule,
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
    ...SALIDAS,
    ...PAGOS,
    ...EMPLEADO,
  ],
  exports: [
    LiquidadorService,
    PerfilNominaService,
    CuentasUsuarioService,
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
    PrimasService,
    LiquidacionContratoService,
    ProvisionesService,
    DesprendiblesService,
    ExportacionesNominaService,
    PagosNominaService,
    FamiliaService,
    DotacionService,
    DotacionEntregasService,
  ],
})
export class NominaModule {}
