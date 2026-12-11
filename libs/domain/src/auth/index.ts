/**
 * API pública del dominio auth. Otros módulos importan SOLO desde aquí
 * (`@erp/domain/auth`), nunca archivos internos ni los repositorios.
 */
export * from './api-key.guard.js';
export * from './api-key.service.js';
export * from './auth.module.js';
export { DirectorioUsuariosService, type NombreUsuario } from './directorio-usuarios.service.js';
export { MODULOS_PERMISOS_POS, PermisosService } from './permisos.service.js';
export { type RespuestaLegado, SesionPosService } from './sesion-pos.service.js';
export { TokenAccesoGuard, tokenBearer } from './token-acceso.guard.js';
export * from './usuario-actual.decorator.js';
export type { UsuarioAutenticado } from './usuario-autenticado.js';
// La regla de acceso vive en @erp/shared (sin dependencias, para no crear ciclos); se re-exporta por compatibilidad.
export { exigirAccesoAUsuario, MENSAJE_OTRO_USUARIO, puedeVerUsuario } from '@erp/shared';
export { type PermisoRequerido, PermisoGuard, RequierePermiso } from './permiso.guard.js';
export {
  AutorizacionPinService,
  type RespuestaAutorizacionPin,
} from './autorizacion-pin.service.js';
export { UsuarioOProveedor, VendedorOProveedorGuard } from './vendedor-o-proveedor.guard.js';
export { ConfiguracionUsuarioService } from './configuracion-usuario.service.js';
export { UsuariosPosService } from './usuarios-pos.service.js';
// Lo que auth necesita de pos y terceros; lo implementa la aplicación (FuentesAuthModule).
export {
  CajaParaAuth,
  type EstadoCajaParaAuth,
  ProveedoresParaAuth,
  type TerminalParaAuth,
} from './fuentes-auth.js';
// Sesión de la aplicación web nueva (apps/web, ADR 0009).
export {
  CABECERA_WEB,
  COOKIE_SESION_WEB,
  leerCookie,
  PermisoWeb,
  SesionWebGuard,
} from './sesion-web.guard.js';
export {
  HORAS_SESION,
  type ResultadoInicio,
  type RevisionInicio,
  SesionWebService,
  type UsuarioWeb,
} from './sesion-web.service.js';
export { PREFIJO_PREFERENCIA, PreferenciasUsuarioService } from './preferencias-usuario.service.js';
export {
  AdministracionUsuariosService,
  type Eliminable,
} from './administracion-usuarios.service.js';
export type { UsuarioFicha, UsuarioFila } from './administracion-usuarios.repositorio.js';
export {
  type FichaGrupo,
  GruposPermisosService,
  type ModuloPermisos,
  type VistaPermisos,
} from './grupos-permisos.service.js';
export type { GrupoFila, MiembroGrupo } from './grupos-permisos.repositorio.js';
export { PestanasUsuarioService, type TienePermiso } from './pestanas-usuario.service.js';
export type { EventoUsuario, TokenApi } from './pestanas-usuario.repositorio.js';
export {
  type ColumnaGrilla,
  type ConfigGrilla,
  ConfigGrillasService,
  type VistaConfigGrilla,
} from './config-grillas.service.js';
export {
  type Apariencia,
  AparienciaService,
  type PaletaInterfaz,
  type TamanoLogoCuadrado,
} from './apariencia.service.js';
