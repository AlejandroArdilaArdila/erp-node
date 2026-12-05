import { ConfiguracionGeneralWebRepositorio } from './configuracion-general-web.repositorio.js';
import { ConfiguracionGeneralWebService } from './configuracion-general-web.service.js';
import { Module } from '@nestjs/common';
import { CatalogosRepositorio } from './catalogos.repositorio.js';
import { ConfiguracionAppPosRepositorio } from './configuracion-app-pos.repositorio.js';
import { ConfiguracionAppPosService } from './configuracion-app-pos.service.js';
import { ConfiguracionApkRepositorio } from './configuracion-apk.repositorio.js';
import { ConfiguracionApkService } from './configuracion-apk.service.js';
import { CiudadesRepositorio } from './ciudades.repositorio.js';
import { ConfiguracionPosService } from './configuracion-pos.service.js';
import { ConstantesRepositorio } from './constantes.repositorio.js';
import { ConstantesService } from './constantes.service.js';
import { CorreoDolibarrService } from './correo-dolibarr.service.js';
import { DiccionariosRepositorio } from './diccionarios.repositorio.js';
import { DiccionariosService } from './diccionarios.service.js';
import { DocumentosDolibarr } from './imagenes-pos.archivos.js';
import { ImagenesPosService } from './imagenes-pos.service.js';
import { FiscalRepositorio } from './fiscal.repositorio.js';
import { FiscalService } from './fiscal.service.js';

/**
 * Dominio configuración: constantes de Dolibarr (llx_const), catálogos
 * generales (ciudades DIAN), la configuración que consume el POS y sus
 * imágenes (logo, fondo del login, encabezado de tirilla).
 */
@Module({
  providers: [
    ConfiguracionGeneralWebRepositorio,
    ConfiguracionGeneralWebService,
    CatalogosRepositorio,
    ConstantesRepositorio,
    CiudadesRepositorio,
    ConstantesService,
    ConfiguracionPosService,
    DocumentosDolibarr,
    ImagenesPosService,
    DiccionariosRepositorio,
    DiccionariosService,
    FiscalRepositorio,
    FiscalService,
    ConfiguracionApkRepositorio,
    ConfiguracionApkService,
    CorreoDolibarrService,
    ConfiguracionAppPosRepositorio,
    ConfiguracionAppPosService,
  ],
  exports: [
    ConfiguracionGeneralWebService,
    ConfiguracionAppPosService,
    ConfiguracionApkService,
    CorreoDolibarrService,
    ConstantesService,
    ConfiguracionPosService,
    ImagenesPosService,
    DiccionariosService,
    FiscalService,
  ],
})
export class ConfiguracionModule {}
