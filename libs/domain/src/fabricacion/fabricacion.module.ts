import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ListasMaterialesRepositorio } from './listas-materiales.repositorio.js';
import { ListasMaterialesService } from './listas-materiales.service.js';

/**
 * Dominio fabricación (área Product Manager, docs/product-manager.md): listas de materiales. Lee la
 * configuración; los productos, unidades y puestos de las líneas van con LEFT JOIN en su
 * repositorio. Ningún otro dominio depende de este.
 */
@Module({
  imports: [ConfiguracionModule],
  providers: [ListasMaterialesRepositorio, ListasMaterialesService],
  exports: [ListasMaterialesService],
})
export class FabricacionModule {}
