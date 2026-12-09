import { Module } from '@nestjs/common';
import { ProductosTiendaRepositorio } from './productos-tienda.repositorio.js';
import { ProductosTiendaService } from './productos-tienda.service.js';

/** Dominio tienda en línea (módulo integrosecommerce de Dolibarr): cola y pantallas. */
@Module({
  providers: [ProductosTiendaRepositorio, ProductosTiendaService],
  exports: [ProductosTiendaService],
})
export class TiendaEnLineaModule {}
