import { Module } from '@nestjs/common';
import { AlmacenesRepositorio } from './almacenes.repositorio.js';
import { AlmacenesService } from './almacenes.service.js';
import { MovimientosStockRepositorio } from './movimientos-stock.repositorio.js';
import { MovimientosStockService } from './movimientos-stock.service.js';
import { TomaFisicaRepositorio } from './toma-fisica.repositorio.js';
import { TomaFisicaService } from './toma-fisica.service.js';

/** Dominio inventario: almacenes, movimientos de stock y toma física. */
@Module({
  providers: [
    AlmacenesRepositorio,
    AlmacenesService,
    MovimientosStockRepositorio,
    MovimientosStockService,
    TomaFisicaRepositorio,
    TomaFisicaService,
  ],
  exports: [AlmacenesService, MovimientosStockService, TomaFisicaService],
})
export class InventarioModule {}
