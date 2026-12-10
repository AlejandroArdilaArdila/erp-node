import { Module } from '@nestjs/common';
import { ClientesTiendaRepositorio } from './clientes-tienda.repositorio.js';
import { ClientesTiendaService } from './clientes-tienda.service.js';
import { PromocionesTiendaRepositorio } from './promociones-tienda.repositorio.js';
import { PromocionesTiendaService } from './promociones-tienda.service.js';
import { ProductosTiendaRepositorio } from './productos-tienda.repositorio.js';
import { ProductosTiendaService } from './productos-tienda.service.js';

/** Dominio tienda en línea (módulo integrosecommerce de Dolibarr): cola y pantallas. */
@Module({
  providers: [
    ProductosTiendaRepositorio,
    ProductosTiendaService,
    ClientesTiendaRepositorio,
    ClientesTiendaService,
    PromocionesTiendaRepositorio,
    PromocionesTiendaService,
  ],
  exports: [ProductosTiendaService, ClientesTiendaService, PromocionesTiendaService],
})
export class TiendaEnLineaModule {}
