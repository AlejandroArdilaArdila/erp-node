import { Module } from '@nestjs/common';
import { CatalogosRepositorio } from './catalogos.repositorio.js';
import { CiudadesRepositorio } from './ciudades.repositorio.js';
import { ConfiguracionPosService } from './configuracion-pos.service.js';
import { ConstantesRepositorio } from './constantes.repositorio.js';
import { ConstantesService } from './constantes.service.js';
import { DocumentosDolibarr } from './imagenes-pos.archivos.js';
import { ImagenesPosService } from './imagenes-pos.service.js';

/**
 * Dominio configuración: constantes de Dolibarr (llx_const), catálogos
 * generales (ciudades DIAN), la configuración que consume el POS y sus
 * imágenes (logo, fondo del login, encabezado de tirilla).
 */
@Module({
  providers: [
    CatalogosRepositorio,
    ConstantesRepositorio,
    CiudadesRepositorio,
    ConstantesService,
    ConfiguracionPosService,
    DocumentosDolibarr,
    ImagenesPosService,
  ],
  exports: [ConstantesService, ConfiguracionPosService, ImagenesPosService],
})
export class ConfiguracionModule {}
