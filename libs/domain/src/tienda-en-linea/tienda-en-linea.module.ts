import { Module } from '@nestjs/common';
import { ClientesTiendaRepositorio } from './clientes-tienda.repositorio.js';
import { ClientesTiendaService } from './clientes-tienda.service.js';
import { ProductosTiendaRepositorio } from './productos-tienda.repositorio.js';
import { ProductosTiendaService } from './productos-tienda.service.js';

/** Dominio tienda en línea (módulo integrosecommerce de Dolibarr): cola y pantallas. */
@Module({
  providers: [
    ProductosTiendaRepositorio,
    ProductosTiendaService,
    ClientesTiendaRepositorio,
    ClientesTiendaService,
  ],
  exports: [ProductosTiendaService, ClientesTiendaService],
})
export class TiendaEnLineaModule {}
