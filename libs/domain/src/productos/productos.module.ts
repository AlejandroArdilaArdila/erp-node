import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { CategoriasRepositorio } from './categorias.repositorio.js';
import { CategoriasService } from './categorias.service.js';
import { CodigosOperativosRepositorio } from './codigos-operativos.repositorio.js';
import { CodigosOperativosService } from './codigos-operativos.service.js';
import { ProductosRepositorio } from './productos.repositorio.js';
import { ProductosService } from './productos.service.js';

/**
 * Dominio productos: productos, categorías, precios, códigos de barra, packs
 * y variantes. Por ahora, categorías, códigos operativos del POS y nombres
 * de productos para otros dominios.
 */
@Module({
  imports: [AuthModule, ConfiguracionModule],
  providers: [
    CategoriasRepositorio,
    CategoriasService,
    CodigosOperativosRepositorio,
    CodigosOperativosService,
    ProductosRepositorio,
    ProductosService,
  ],
  exports: [CategoriasService, CodigosOperativosService, ProductosService],
})
export class ProductosModule {}
