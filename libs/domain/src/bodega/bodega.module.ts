import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ComprasModule } from '@erp/domain/compras';
import { InventarioModule } from '@erp/domain/inventario';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { AlmacenadosBodegaService } from './almacenados-bodega.service.js';
import { BodegaRepositorio } from './bodega.repositorio.js';
import { BodegaService } from './bodega.service.js';
import { ConteoBodegaService } from './conteo-bodega.service.js';
import { InformesBodegaService } from './informes-bodega.service.js';
import { RecepcionesBodegaService } from './recepciones-bodega.service.js';
import { SalidasBodegaService } from './salidas-bodega.service.js';
import { UbicacionesRepositorio } from './ubicaciones.repositorio.js';

/** Dominio bodega: la bodega de integrosewm (pasillos, racks, categorías y ubicaciones). */
@Module({
  imports: [AuthModule, InventarioModule, ComprasModule, ProductosModule, TercerosModule],
  providers: [
    BodegaRepositorio,
    BodegaService,
    UbicacionesRepositorio,
    RecepcionesBodegaService,
    AlmacenadosBodegaService,
    SalidasBodegaService,
    InformesBodegaService,
    ConteoBodegaService,
  ],
  exports: [
    BodegaService,
    RecepcionesBodegaService,
    AlmacenadosBodegaService,
    SalidasBodegaService,
    InformesBodegaService,
    ConteoBodegaService,
  ],
})
export class BodegaModule {}
