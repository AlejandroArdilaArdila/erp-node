import { Module } from '@nestjs/common';
import { AlmacenesRepositorio } from './almacenes.repositorio.js';
import { AlmacenesService } from './almacenes.service.js';
import { ConsultaStockRepositorio } from './consulta-stock.repositorio.js';
import { ConsultaStockService } from './consulta-stock.service.js';
import { MovimientosStockRepositorio } from './movimientos-stock.repositorio.js';
import { MovimientosStockService } from './movimientos-stock.service.js';
import { TomaFisicaRepositorio } from './toma-fisica.repositorio.js';
import { TomaFisicaService } from './toma-fisica.service.js';

/** Dominio inventario: almacenes, movimientos de stock, toma física y consultas de stock (web). */
@Module({
  providers: [
    AlmacenesRepositorio,
    AlmacenesService,
    ConsultaStockRepositorio,
    ConsultaStockService,
    MovimientosStockRepositorio,
    MovimientosStockService,
    TomaFisicaRepositorio,
    TomaFisicaService,
  ],
  exports: [AlmacenesService, ConsultaStockService, MovimientosStockService, TomaFisicaService],
})
export class InventarioModule {}
