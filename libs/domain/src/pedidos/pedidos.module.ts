import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { CorreoModule } from '@erp/domain/correo';
import { DocumentosModule } from '@erp/domain/documentos';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { PedidosCabeceraRepositorio } from './pedidos-cabecera.repositorio.js';
import { PedidosCabeceraService } from './pedidos-cabecera.service.js';
import { PedidoDesdePresupuestoRepositorio } from './pedido-desde-presupuesto.repositorio.js';
import { PedidoDesdePresupuestoService } from './pedido-desde-presupuesto.service.js';
import { PedidosEdicionRepositorio } from './pedidos-edicion.repositorio.js';
import { PedidosEdicionService } from './pedidos-edicion.service.js';
import { PedidosLineasRepositorio } from './pedidos-lineas.repositorio.js';
import { PedidosLineasService } from './pedidos-lineas.service.js';
import { PedidoPdfRepositorio } from './pedido-pdf.repositorio.js';
import { PedidosCorreoService } from './pedidos-correo.service.js';
import { PedidosPdfService } from './pedidos-pdf.service.js';
import { PedidosRepositorio } from './pedidos.repositorio.js';
import { PedidosService } from './pedidos.service.js';
import { PedidosWebRepositorio } from './pedidos-web.repositorio.js';
import { PedidosWebService } from './pedidos-web.service.js';

/**
 * Dominio pedidos: órdenes de venta (llx_commande), preórdenes (integrospresta) y pedidos creados
 * desde un presupuesto firmado.
 */
@Module({
  imports: [ConfiguracionModule, CorreoModule, DocumentosModule, ProductosModule, TercerosModule],
  providers: [
    PedidosRepositorio,
    PedidosService,
    PedidoDesdePresupuestoRepositorio,
    PedidoDesdePresupuestoService,
    PedidosWebRepositorio,
    PedidosWebService,
    PedidosEdicionRepositorio,
    PedidosEdicionService,
    PedidoPdfRepositorio,
    PedidosPdfService,
    PedidosCorreoService,
    PedidosCabeceraRepositorio,
    PedidosCabeceraService,
    PedidosLineasRepositorio,
    PedidosLineasService,
  ],
  exports: [
    PedidosService,
    PedidoDesdePresupuestoService,
    PedidosWebService,
    PedidosEdicionService,
    PedidosPdfService,
    PedidosCorreoService,
    PedidosCabeceraService,
    PedidosLineasService,
  ],
})
export class PedidosModule {}
