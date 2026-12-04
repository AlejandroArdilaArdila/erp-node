import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { DocumentosModule } from '@erp/domain/documentos';
import { InventarioModule } from '@erp/domain/inventario';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { FacturasProveedorService } from './facturas-proveedor.service.js';

/**
 * Dominio compras: facturas de proveedor (llx_facture_fourn*) y sus pagos con comprobantes de
 * egreso de integros (llx_integros_comprobantes_egresos*). Etapa 1: consulta.
 */
@Module({
  imports: [ConfiguracionModule, ContabilidadModule, DocumentosModule, InventarioModule],
  providers: [FacturasProveedorRepositorio, FacturasProveedorService],
  exports: [FacturasProveedorService],
})
export class ComprasModule {}
