import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import {
  PROVEEDORES_CONFIGURACION_NOMINA,
  SERVICIOS_CONFIGURACION_NOMINA,
} from './configuracion/index.js';
import { AuditoriaUsuarioNominaRepositorio } from './perfil/auditoria-usuario-nomina.repositorio.js';
import { AuditoriaUsuarioNominaService } from './perfil/auditoria-usuario-nomina.service.js';
import { CuentasUsuarioRepositorio } from './perfil/cuentas-usuario.repositorio.js';
import { CuentasUsuarioService } from './perfil/cuentas-usuario.service.js';
import { PerfilNominaRepositorio } from './perfil/perfil-nomina.repositorio.js';
import { PerfilNominaService } from './perfil/perfil-nomina.service.js';

/**
 * Dominio nómina: reemplaza custom/nomina de Dolibarr por etapas (docs/nomina.md). Etapa 1: perfil
 * de nómina del usuario, cuentas bancarias, configuración y valores anuales.
 */
@Module({
  imports: [AuthModule, ConfiguracionModule],
  providers: [
    // perfil de nómina y cuentas bancarias del usuario
    AuditoriaUsuarioNominaRepositorio,
    AuditoriaUsuarioNominaService,
    PerfilNominaRepositorio,
    PerfilNominaService,
    CuentasUsuarioRepositorio,
    CuentasUsuarioService,
    // configuración de nómina, ajustes y valores anuales
    ...PROVEEDORES_CONFIGURACION_NOMINA,
  ],
  exports: [PerfilNominaService, CuentasUsuarioService, ...SERVICIOS_CONFIGURACION_NOMINA],
})
export class NominaModule {}
