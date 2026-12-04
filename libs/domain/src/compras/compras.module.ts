import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { DocumentosModule } from '@erp/domain/documentos';
import { InventarioModule } from '@erp/domain/inventario';
import { AlcanceComprasService } from './alcance-compras.service.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { FacturasProveedorService } from './facturas-proveedor.service.js';
import { OrdenesCompraEdicionRepositorio } from './ordenes-compra-edicion.repositorio.js';
import { OrdenesCompraEdicionService } from './ordenes-compra-edicion.service.js';
import { OrdenesCompraRepositorio } from './ordenes-compra.repositorio.js';
import { OrdenesCompraService } from './ordenes-compra.service.js';

/**
 * Dominio compras: órdenes de compra (llx_commande_fournisseur*), facturas de proveedor
 * (llx_facture_fourn*) y sus pagos con comprobantes de egreso de integros
 * (llx_integros_comprobantes_egresos*). Órdenes: consulta y edición hasta la aprobación.
 */
@Module({
  imports: [ConfiguracionModule, ContabilidadModule, DocumentosModule, InventarioModule],
  providers: [
    AlcanceComprasService,
    FacturasProveedorRepositorio,
    FacturasProveedorService,
    OrdenesCompraEdicionRepositorio,
    OrdenesCompraEdicionService,
    OrdenesCompraRepositorio,
    OrdenesCompraService,
  ],
  exports: [FacturasProveedorService, OrdenesCompraEdicionService, OrdenesCompraService],
})
export class ComprasModule {}
