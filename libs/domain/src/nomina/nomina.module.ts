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
import { ComprasModule } from '@erp/domain/compras';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { BaseNominaRepositorio } from './comun/base-nomina.repositorio.js';
import { ParametrosNominaService } from './comun/parametros-nomina.service.js';
import { LiquidacionContratoRepositorio } from './liquidacion-contrato/liquidacion-contrato.repositorio.js';
import { LiquidacionContratoService } from './liquidacion-contrato/liquidacion-contrato.service.js';
import { ProvisionesRepositorio } from './provisiones/provisiones.repositorio.js';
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
import { VacacionesRepositorio } from './vacaciones/vacaciones.repositorio.js';
import { VacacionesService } from './vacaciones/vacaciones.service.js';
import { CesantiasRepositorio } from './cesantias/cesantias.repositorio.js';
import { CesantiasService } from './cesantias/cesantias.service.js';
import { ConceptosRepositorio } from './conceptos/conceptos.repositorio.js';
import { ConceptosService } from './conceptos/conceptos.service.js';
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
  VacacionesService,
  PrimasRepositorio,
  PrimasService,
  LiquidacionContratoRepositorio,
  LiquidacionContratoService,
  ProvisionesRepositorio,
  ProvisionesService,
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
 * Dominio nómina: reemplaza custom/nomina de Dolibarr por etapas (docs/nomina.md). Etapa 1: perfil
 * de nómina del usuario, cuentas bancarias, configuración y valores anuales. Etapa 2: jornada,
 * horas extra, turnos y novedades. Etapa 4: liquidación. Todos los bloques se apoyan en la base
 * común (./comun).
 */
@Module({
  imports: [AuthModule, ComprasModule, ConfiguracionModule, ContabilidadModule],
  providers: [
    ...COMUN,
    ...PERFIL,
    ...PROVEEDORES_CONFIGURACION_NOMINA,
    ...ASISTENCIA,
    ...LIQUIDACION,
    ...PRESTACIONES,
    ...SEGURIDAD_SOCIAL,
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
    PagosEntidadesService,
    PilaService,
    Certificado220Service,
    NominaElectronicaService,
  ],
})
export class NominaModule {}
