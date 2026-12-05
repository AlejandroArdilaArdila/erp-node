/** API pública del dominio configuración. */
export {
  type ActualizacionPosLegado,
  type CatalogosProductoLegado,
  ConfiguracionPosService,
  type DepartamentosYCiudadesLegado,
  type OpcionLegado,
} from './configuracion-pos.service.js';
export { ConfiguracionModule } from './configuracion.module.js';
export { ConstantesService } from './constantes.service.js';
export { type ImagenPos, ImagenesPosService, tipoImagenDeQuery } from './imagenes-pos.service.js';
export {
  type CiudadDian,
  DiccionariosService,
  type ExclusionRetencion,
} from './diccionarios.service.js';
export { FiscalService, type RespuestaLicencias } from './fiscal.service.js';
export { ConfiguracionApkService } from './configuracion-apk.service.js';
export { CorreoDolibarrService } from './correo-dolibarr.service.js';
export { ConfiguracionAppPosService } from './configuracion-app-pos.service.js';
export {
  ConfiguracionGeneralWebService,
  type PantallaConfiguracionGeneral,
  SECCIONES_GENERAL,
} from './configuracion-general-web.service.js';
