import { Module } from '@nestjs/common';
import { InventarioModule } from '@erp/domain/inventario';
import { BodegaRepositorio } from './bodega.repositorio.js';
import { BodegaService } from './bodega.service.js';

/** Dominio bodega: la bodega de integrosewm (pasillos, racks y categorías de rack). */
@Module({
  imports: [InventarioModule],
  providers: [BodegaRepositorio, BodegaService],
  exports: [BodegaService],
})
export class BodegaModule {}
