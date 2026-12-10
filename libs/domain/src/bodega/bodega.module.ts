import { Module } from '@nestjs/common';
import { ComprasModule } from '@erp/domain/compras';
import { InventarioModule } from '@erp/domain/inventario';
import { ProductosModule } from '@erp/domain/productos';
import { AlmacenadosBodegaService } from './almacenados-bodega.service.js';
import { BodegaRepositorio } from './bodega.repositorio.js';
import { BodegaService } from './bodega.service.js';
import { RecepcionesBodegaService } from './recepciones-bodega.service.js';
import { UbicacionesRepositorio } from './ubicaciones.repositorio.js';

/** Dominio bodega: la bodega de integrosewm (pasillos, racks, categorías y ubicaciones). */
@Module({
  imports: [InventarioModule, ComprasModule, ProductosModule],
  providers: [
    BodegaRepositorio,
    BodegaService,
    UbicacionesRepositorio,
    RecepcionesBodegaService,
    AlmacenadosBodegaService,
  ],
  exports: [BodegaService, RecepcionesBodegaService, AlmacenadosBodegaService],
})
export class BodegaModule {}
