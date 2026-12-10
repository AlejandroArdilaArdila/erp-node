import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ClienteTienda } from './cliente-tienda.js';
import { ClientesTiendaRepositorio } from './clientes-tienda.repositorio.js';
import { ClientesTiendaService } from './clientes-tienda.service.js';
import { PromocionesTiendaRepositorio } from './promociones-tienda.repositorio.js';
import { PromocionesTiendaService } from './promociones-tienda.service.js';
import { ProductosTiendaRepositorio } from './productos-tienda.repositorio.js';
import { ProductosTiendaService } from './productos-tienda.service.js';
import { TiendaConfigRepositorio } from './tienda-config.repositorio.js';
import { TiendaConfigService } from './tienda-config.service.js';

/** Dominio tienda en línea (módulo integrosecommerce de Dolibarr): cola y pantallas. */
@Module({
  imports: [ConfiguracionModule],
  providers: [
    ProductosTiendaRepositorio,
    ProductosTiendaService,
    ClientesTiendaRepositorio,
    ClientesTiendaService,
    PromocionesTiendaRepositorio,
    PromocionesTiendaService,
    TiendaConfigRepositorio,
    ClienteTienda,
    TiendaConfigService,
  ],
  exports: [
    ProductosTiendaService,
    ClientesTiendaService,
    PromocionesTiendaService,
    TiendaConfigService,
  ],
})
export class TiendaEnLineaModule {}
