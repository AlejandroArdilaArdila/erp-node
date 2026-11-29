import { Module } from '@nestjs/common';
import { InventarioModule } from '@erp/domain/inventario';
import { TercerosModule } from '@erp/domain/terceros';
import { AperturasCajaService } from './aperturas-caja.service.js';
import { AperturasRepositorio } from './aperturas.repositorio.js';
import { CajaService } from './caja.service.js';
import { MovimientosCajaRepositorio } from './movimientos-caja.repositorio.js';
import { RegistrosPosRepositorio } from './registros-pos.repositorio.js';
import { RegistrosPosService } from './registros-pos.service.js';
import { TerminalesRepositorio } from './terminales.repositorio.js';

/** Dominio POS: terminales, apertura y cierre de caja, y los registros que sube el POS. */
@Module({
  imports: [InventarioModule, TercerosModule],
  providers: [
    TerminalesRepositorio,
    CajaService,
    AperturasRepositorio,
    AperturasCajaService,
    MovimientosCajaRepositorio,
    RegistrosPosRepositorio,
    RegistrosPosService,
  ],
  exports: [CajaService, AperturasCajaService, RegistrosPosService],
})
export class PosDominioModule {}
