import { ImportacionXmlCompraRepositorio } from './importacion-xml-compra.repositorio.js';
import { ImportacionXmlCompraService } from './importacion-xml-compra.service.js';
import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { DocumentosModule } from '@erp/domain/documentos';
import { FacturacionModule } from '@erp/domain/facturacion';
import { InventarioModule } from '@erp/domain/inventario';
import { AlcanceComprasService } from './alcance-compras.service.js';
import { AsientoCompraRepositorio } from './asiento-compra.repositorio.js';
import { AsientoCompraService } from './asiento-compra.service.js';
import { ComprasSugeridasOrdenesService } from './compras-sugeridas-ordenes.service.js';
import { ComprasSugeridasRepositorio } from './compras-sugeridas.repositorio.js';
import { ComprasSugeridasService } from './compras-sugeridas.service.js';
import { FacturasProveedorEdicionRepositorio } from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';
import { EfectosValidacionCompraService } from './efectos-validacion-compra.service.js';
import { FacturasProveedorValidacionRepositorio } from './facturas-proveedor-validacion.repositorio.js';
import { FacturasProveedorLineaService } from './facturas-proveedor-linea.service.js';
import { EgresosLibresRepositorio } from './egresos-libres.repositorio.js';
import { EgresosListadoRepositorio } from './egresos-listado.repositorio.js';
import { EgresosListadoService } from './egresos-listado.service.js';
import { EgresosDocumentoService } from './egresos-documento.service.js';
import { OrdenesCompraCorreoService } from './ordenes-compra-correo.service.js';
import { CorreoModule } from '@erp/domain/correo';
import { EgresosLibresService } from './egresos-libres.service.js';
import { EgresosProveedorRepositorio } from './egresos-proveedor.repositorio.js';
import { EgresosProveedorService } from './egresos-proveedor.service.js';
import { EnvioDocumentoSoporteService } from './envio-documento-soporte.service.js';
import { FacturasProveedorValidacionService } from './facturas-proveedor-validacion.service.js';
import { AnulacionNotaCreditoService } from './anulacion-nota-credito.service.js';
import { AbandonoFacturaProveedorService } from './abandono-factura-proveedor.service.js';
import { ConfiguracionComprasSugeridasService } from './configuracion-compras-sugeridas.service.js';
import { DocumentoSoporteRepositorio } from './documento-soporte.repositorio.js';
import { DocumentoSoporteService } from './documento-soporte.service.js';
import { ExcelComprasSugeridasService } from './excel-compras-sugeridas.service.js';
import { FormulasComprasSugeridasService } from './formulas-compras-sugeridas.service.js';
import { HistorialComprasSugeridasRepositorio } from './historial-compras-sugeridas.repositorio.js';
import { HistorialComprasSugeridasService } from './historial-compras-sugeridas.service.js';
import { HistorialOrdenesSugeridasRepositorio } from './historial-ordenes-sugeridas.repositorio.js';
import { HistorialOrdenesSugeridasService } from './historial-ordenes-sugeridas.service.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { FacturasProveedorService } from './facturas-proveedor.service.js';
import { OrdenesCompraEdicionRepositorio } from './ordenes-compra-edicion.repositorio.js';
import { OrdenesCompraEdicionService } from './ordenes-compra-edicion.service.js';
import { OrdenesCompraLineaRepositorio } from './ordenes-compra-linea.repositorio.js';
import { OrdenesCompraLineaService } from './ordenes-compra-linea.service.js';
import { OrdenesCompraPdfService } from './ordenes-compra-pdf.service.js';
import { DocumentoSoportePdfService } from './documento-soporte-pdf.service.js';
import { OrdenesCompraRecepcionRepositorio } from './ordenes-compra-recepcion.repositorio.js';
import { OrdenesCompraRecepcionService } from './ordenes-compra-recepcion.service.js';
import { OrdenesCompraRepositorio } from './ordenes-compra.repositorio.js';
import { OrdenesCompraService } from './ordenes-compra.service.js';
import { RetencionesCompraRepositorio } from './retenciones-compra.repositorio.js';
import { RetencionesCompraService } from './retenciones-compra.service.js';
import { MotorEgresosModule } from './motor-egresos.module.js';

/**
 * Dominio compras: órdenes de compra (llx_commande_fournisseur*), facturas de proveedor
 * (llx_facture_fourn*) y sus pagos con comprobantes de egreso de integros
 * (llx_integros_comprobantes_egresos*). Facturas: consulta y, en borrador, crearlas desde la orden,
 * cambiar la cabecera y sus líneas (con retenciones) y eliminarlas. Órdenes: consulta, edición hasta la aprobación, pedir, recibir y clasificar.
 * Órdenes: PDF institucional (formato de integros). Compras sugeridas: el cálculo de qué comprar según el consumo y las órdenes que se crean desde ahí.
 */
@Module({
  imports: [
    ConfiguracionModule,
    ContabilidadModule,
    CorreoModule,
    DocumentosModule,
    FacturacionModule,
    InventarioModule,
    MotorEgresosModule,
  ],
  providers: [
    ImportacionXmlCompraRepositorio,
    ImportacionXmlCompraService,
    AlcanceComprasService,
    AsientoCompraRepositorio,
    AsientoCompraService,
    ComprasSugeridasOrdenesService,
    ComprasSugeridasRepositorio,
    ComprasSugeridasService,
    FacturasProveedorEdicionRepositorio,
    FacturasProveedorEdicionService,
    EfectosValidacionCompraService,
    FacturasProveedorValidacionRepositorio,
    FacturasProveedorValidacionService,
    EnvioDocumentoSoporteService,
    AnulacionNotaCreditoService,
    AbandonoFacturaProveedorService,
    ConfiguracionComprasSugeridasService,
    FormulasComprasSugeridasService,
    HistorialComprasSugeridasRepositorio,
    HistorialComprasSugeridasService,
    HistorialOrdenesSugeridasRepositorio,
    HistorialOrdenesSugeridasService,
    DocumentoSoporteRepositorio,
    DocumentoSoporteService,
    ExcelComprasSugeridasService,
    FacturasProveedorLineaService,
    EgresosProveedorRepositorio,
    EgresosProveedorService,
    EgresosLibresRepositorio,
    EgresosLibresService,
    EgresosListadoRepositorio,
    EgresosListadoService,
    EgresosDocumentoService,
    OrdenesCompraCorreoService,
    FacturasProveedorRepositorio,
    FacturasProveedorService,
    OrdenesCompraEdicionRepositorio,
    OrdenesCompraEdicionService,
    OrdenesCompraLineaRepositorio,
    OrdenesCompraLineaService,
    OrdenesCompraPdfService,
    DocumentoSoportePdfService,
    OrdenesCompraRecepcionRepositorio,
    OrdenesCompraRecepcionService,
    OrdenesCompraRepositorio,
    OrdenesCompraService,
    RetencionesCompraRepositorio,
    RetencionesCompraService,
  ],
  exports: [
    ImportacionXmlCompraService,
    ComprasSugeridasOrdenesService,
    ComprasSugeridasService,
    FacturasProveedorEdicionService,
    FacturasProveedorService,
    FacturasProveedorValidacionService,
    EnvioDocumentoSoporteService,
    AnulacionNotaCreditoService,
    AbandonoFacturaProveedorService,
    ConfiguracionComprasSugeridasService,
    FormulasComprasSugeridasService,
    HistorialComprasSugeridasService,
    HistorialOrdenesSugeridasService,
    ExcelComprasSugeridasService,
    FacturasProveedorLineaService,
    EgresosProveedorService,
    EgresosLibresService,
    EgresosListadoService,
    EgresosDocumentoService,
    OrdenesCompraCorreoService,
    OrdenesCompraEdicionService,
    OrdenesCompraLineaService,
    OrdenesCompraPdfService,
    DocumentoSoportePdfService,
    OrdenesCompraRecepcionService,
    OrdenesCompraService,
  ],
})
export class ComprasModule {}
