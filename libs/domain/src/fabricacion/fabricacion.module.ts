import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { DocumentosModule } from '@erp/domain/documentos';
import { ListasMaterialesEdicionRepositorio } from './listas-materiales-edicion.repositorio.js';
import { ListasMaterialesEdicionService } from './listas-materiales-edicion.service.js';
import { ListasMaterialesRepositorio } from './listas-materiales.repositorio.js';
import { ListasMaterialesService } from './listas-materiales.service.js';
import { OrdenesFabricacionRepositorio } from './ordenes-fabricacion.repositorio.js';
import { OrdenesFabricacionService } from './ordenes-fabricacion.service.js';
import { PuestosTrabajoRepositorio } from './puestos-trabajo.repositorio.js';
import { PuestosTrabajoService } from './puestos-trabajo.service.js';

/**
 * Dominio fabricación (área Product Manager, docs/product-manager.md): listas de materiales y
 * puestos de trabajo y órdenes de fabricación (sin movimientos de stock, fase 4a). Lee la configuración y los grupos de usuarios (auth); los productos, unidades
 * y puestos de las líneas van con LEFT JOIN en su repositorio. Al validar o eliminar una lista
 * renombra o borra su carpeta de documentos (documentos). Ningún otro dominio depende de este.
 */
@Module({
  imports: [AuthModule, ConfiguracionModule, DocumentosModule],
  providers: [
    ListasMaterialesRepositorio,
    ListasMaterialesService,
    ListasMaterialesEdicionRepositorio,
    ListasMaterialesEdicionService,
    OrdenesFabricacionRepositorio,
    OrdenesFabricacionService,
    PuestosTrabajoRepositorio,
    PuestosTrabajoService,
  ],
  exports: [
    ListasMaterialesService,
    ListasMaterialesEdicionService,
    OrdenesFabricacionService,
    PuestosTrabajoService,
  ],
})
export class FabricacionModule {}
