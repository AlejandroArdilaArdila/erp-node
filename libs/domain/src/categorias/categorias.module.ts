import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ProductosModule } from '@erp/domain/productos';
import { CategoriasWebRepositorio } from './categorias-web.repositorio.js';
import { CategoriasWebService } from './categorias-web.service.js';

/**
 * Dominio categorías: llx_categorie y sus tablas de vínculo (productos, terceros, contactos,
 * cuentas, usuarios, bodegas). Las categorías del POS (apipos) siguen en productos.
 *
 * Deuda: para mostrar los elementos, el repositorio lee el nombre de cada uno de su tabla
 * (llx_product, llx_societe…), que es de otro dominio; solo lectura, como `documentos`.
 */
@Module({
  imports: [ConfiguracionModule, ProductosModule],
  providers: [CategoriasWebRepositorio, CategoriasWebService],
  exports: [CategoriasWebService],
})
export class CategoriasModule {}
