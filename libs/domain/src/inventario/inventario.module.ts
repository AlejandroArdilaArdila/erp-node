import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { BodegasRepositorio } from './bodegas.repositorio.js';
import { BodegasService } from './bodegas.service.js';
import { TrasladosRepositorio } from './traslados.repositorio.js';
import { TrasladosService } from './traslados.service.js';
import { TomaWebRepositorio } from './toma-web.repositorio.js';
import { TomaWebService } from './toma-web.service.js';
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
  imports: [ConfiguracionModule],
  providers: [
    BodegasRepositorio,
    BodegasService,
    TrasladosRepositorio,
    TrasladosService,
    AlmacenesRepositorio,
    AlmacenesService,
    ConsultaStockRepositorio,
    ConsultaStockService,
    MovimientosStockRepositorio,
    MovimientosStockService,
    TomaFisicaRepositorio,
    TomaFisicaService,
    TomaWebRepositorio,
    TomaWebService,
  ],
  exports: [
    AlmacenesService,
    BodegasService,
    TrasladosService,
    TomaWebService,
    ConsultaStockService,
    MovimientosStockService,
    TomaFisicaService,
  ],
})
export class InventarioModule {}
