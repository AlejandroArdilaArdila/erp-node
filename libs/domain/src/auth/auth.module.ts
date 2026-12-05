import { AdministracionUsuariosRepositorio } from './administracion-usuarios.repositorio.js';
import { AdministracionUsuariosService } from './administracion-usuarios.service.js';
import { AutorizacionPinService } from './autorizacion-pin.service.js';
import { ReferenciasUsuarioRepositorio } from './referencias-usuario.repositorio.js';
import { GruposPermisosRepositorio } from './grupos-permisos.repositorio.js';
import { GruposPermisosService } from './grupos-permisos.service.js';
import { PestanasUsuarioRepositorio } from './pestanas-usuario.repositorio.js';
import { PestanasUsuarioService } from './pestanas-usuario.service.js';
import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { DocumentosModule } from '@erp/domain/documentos';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApiKeyService } from './api-key.service.js';
import { DirectorioUsuariosService } from './directorio-usuarios.service.js';
import { PermisosRepositorio } from './permisos.repositorio.js';
import { PermisoGuard } from './permiso.guard.js';
import { PermisosService } from './permisos.service.js';
import { PreferenciasUsuarioRepositorio } from './preferencias-usuario.repositorio.js';
import { PreferenciasUsuarioService } from './preferencias-usuario.service.js';
import { AparienciaService } from './apariencia.service.js';
import { ConfigGrillasService } from './config-grillas.service.js';
import { SesionPosService } from './sesion-pos.service.js';
import { SesionWebGuard } from './sesion-web.guard.js';
import { SesionWebService } from './sesion-web.service.js';
import { SesionesDispositivoRepositorio } from './sesiones-dispositivo.repositorio.js';
import { TokenAccesoGuard } from './token-acceso.guard.js';
import { TokensRepositorio } from './tokens.repositorio.js';
import { UsuariosRepositorio } from './usuarios.repositorio.js';
import { UsuariosPosRepositorio } from './usuarios-pos.repositorio.js';
import { UsuariosPosService } from './usuarios-pos.service.js';
import { ConfiguracionUsuarioRepositorio } from './configuracion-usuario.repositorio.js';
import { ConfiguracionUsuarioService } from './configuracion-usuario.service.js';
import { VendedorOProveedorGuard } from './vendedor-o-proveedor.guard.js';

/**
 * Dominio auth: identidad de usuarios de Dolibarr.
 *  - DOLAPIKEY (ApiKeyGuard): la mayoría de servicios del POS.
 *  - Sesión del POS (SesionPosService + TokenAccesoGuard): login, refresh, logout, /me.
 *  - Permisos de Dolibarr (PermisosService): réplica de Usuario::tieneDerecho de apipos.
 *  - Datos públicos de usuarios para otros dominios (DirectorioUsuariosService).
 * El login web del ERP (sesión con cookie) llega con apps/web (fase 2).
 */
@Module({
  // Sin pos ni terceros: lo que necesita de ellos llega por CajaParaAuth y ProveedoresParaAuth
  // (fuentes-auth.ts), que provee la aplicación.
  imports: [ConfiguracionModule, DocumentosModule],
  providers: [
    UsuariosRepositorio,
    TokensRepositorio,
    SesionesDispositivoRepositorio,
    ApiKeyService,
    ApiKeyGuard,
    SesionPosService,
    TokenAccesoGuard,
    SesionWebService,
    SesionWebGuard,
    PermisosRepositorio,
    PermisosService,
    PermisoGuard,
    DirectorioUsuariosService,
    AutorizacionPinService,
    VendedorOProveedorGuard,
    ConfiguracionUsuarioRepositorio,
    ConfiguracionUsuarioService,
    UsuariosPosRepositorio,
    UsuariosPosService,
    PreferenciasUsuarioRepositorio,
    PreferenciasUsuarioService,
    ConfigGrillasService,
    AparienciaService,
    AdministracionUsuariosRepositorio,
    ReferenciasUsuarioRepositorio,
    AdministracionUsuariosService,
    GruposPermisosRepositorio,
    GruposPermisosService,
    PestanasUsuarioRepositorio,
    PestanasUsuarioService,
  ],
  exports: [
    ConfigGrillasService,
    AparienciaService,
    AdministracionUsuariosService,
    GruposPermisosService,
    PestanasUsuarioService,
    PreferenciasUsuarioService,
    SesionWebService,
    SesionWebGuard,
    UsuariosPosService,
    ConfiguracionUsuarioService,
    VendedorOProveedorGuard,
    ApiKeyService,
    ApiKeyGuard,
    SesionPosService,
    TokenAccesoGuard,
    PermisosService,
    PermisoGuard,
    DirectorioUsuariosService,
    AutorizacionPinService,
  ],
})
export class AuthModule {}
