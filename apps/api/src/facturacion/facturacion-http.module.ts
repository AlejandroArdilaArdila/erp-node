import { PedidosModule } from '@erp/domain/pedidos';
import { ResolucionesWebController } from './resoluciones-web.controller.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { FacturacionModule } from '@erp/domain/facturacion';
import { PosDominioModule } from '@erp/domain/pos';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { CotizacionesController } from './cotizaciones.controller.js';
import { DianController } from './dian.controller.js';
import { FacturaPublicaController } from './factura-publica.controller.js';
import { FacturasWebController } from './facturas-web.controller.js';
import { RecibosCajaWebController } from './recibos-caja-web.controller.js';
import { PresupuestosWebController } from './presupuestos-web.controller.js';
import { FacturasPosController } from './facturas-pos.controller.js';
import { FuentesFacturacion } from './fuentes-facturacion.js';
import { PedidosPosController } from './pedidos-pos.controller.js';
import { VentaPosController } from './venta-pos.controller.js';

@Module({
  imports: [
    AuthModule,
    FacturacionModule,
    TercerosModule,
    ProductosModule,
    ConfiguracionModule,
    PosDominioModule,
    PedidosModule,
  ],
  controllers: [
    FacturasWebController,
    RecibosCajaWebController,
    PresupuestosWebController,
    VentaPosController,
    CotizacionesController,
    PedidosPosController,
    FacturasPosController,
    DianController,
    FacturaPublicaController,
    ResolucionesWebController,
  ],
  providers: [FuentesFacturacion],
})
export class FacturacionHttpModule {}
