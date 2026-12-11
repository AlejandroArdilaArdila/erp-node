import { Module } from '@nestjs/common';
import { DatabaseModule } from '@erp/database';
import { ConfigModule, LoggingModule } from '@erp/shared';
import { FuentesAuthModule } from './auth/fuentes-auth.module.js';
import { AuthHttpModule } from './auth/auth-http.module.js';
import { CarruselHttpModule } from './carrusel/carrusel-http.module.js';
import { BancosHttpModule } from './bancos/bancos-http.module.js';
import { CategoriasHttpModule } from './categorias/categorias-http.module.js';
import { ComprasHttpModule } from './compras/compras-http.module.js';
import { ConfiguracionHttpModule } from './configuracion/configuracion-http.module.js';
import { ContabilidadHttpModule } from './contabilidad/contabilidad-http.module.js';
import { HealthModule } from './health/health.module.js';
import { InformesHttpModule } from './informes/informes-http.module.js';
import { InventarioHttpModule } from './inventario/inventario-http.module.js';
import { MensajesHttpModule } from './mensajes/mensajes-http.module.js';
import { TiempoRealHttpModule } from './tiempo-real/tiempo-real-http.module.js';
import { PagosHttpModule } from './pagos/pagos-http.module.js';
import { PedidosHttpModule } from './pedidos/pedidos-http.module.js';
import { ProveedoresHttpModule } from './proveedores/proveedores-http.module.js';
import { AppMovilHttpModule } from './apk/app-movil-http.module.js';
import { FabricacionHttpModule } from './fabricacion/fabricacion-http.module.js';
import { FacturacionHttpModule } from './facturacion/facturacion-http.module.js';
import { PosModule } from './pos/pos.module.js';
import { ProductosHttpModule } from './productos/productos-http.module.js';
import { NominaHttpModule } from './nomina/nomina-http.module.js';
import { SorteosHttpModule } from './sorteos/sorteos-http.module.js';
import { ControlAccesoHttpModule } from './control-acceso/control-acceso-http.module.js';
import { CorreoHttpModule } from './correo/correo-http.module.js';
import { TiendaEnLineaHttpModule } from './tienda-en-linea/tienda-en-linea-http.module.js';
import { ControlTiempoHttpModule } from './control-tiempo/control-tiempo-http.module.js';
import { ViaticosHttpModule } from './viaticos/viaticos-http.module.js';
import { AgendaHttpModule } from './agenda/agenda-http.module.js';
import { BodegaHttpModule } from './bodega/bodega-http.module.js';
import { TercerosHttpModule } from './terceros/terceros-http.module.js';
import { TirillasHttpModule } from './tirillas/tirillas-http.module.js';

/**
 * Raíz de la API. Aquí solo se registran módulos HTTP (controladores);
 * la lógica de negocio vive en libs/domain y se importa desde cada módulo HTTP.
 */
@Module({
  imports: [
    ConfigModule.forRoot(),
    LoggingModule,
    DatabaseModule,
    HealthModule,
    FuentesAuthModule,
    AuthHttpModule,
    PosModule,
    FacturacionHttpModule,
    ProductosHttpModule,
    BancosHttpModule,
    CategoriasHttpModule,
    MensajesHttpModule,
    TiempoRealHttpModule,
    ConfiguracionHttpModule,
    ContabilidadHttpModule,
    NominaHttpModule,
    SorteosHttpModule,
    ControlAccesoHttpModule,
    CorreoHttpModule,
    TiendaEnLineaHttpModule,
    ControlTiempoHttpModule,
    ViaticosHttpModule,
    AgendaHttpModule,
    BodegaHttpModule,
    TirillasHttpModule,
    TercerosHttpModule,
    CarruselHttpModule,
    InformesHttpModule,
    InventarioHttpModule,
    FabricacionHttpModule,
    PedidosHttpModule,
    ProveedoresHttpModule,
    AppMovilHttpModule,
    PagosHttpModule,
    ComprasHttpModule,
  ],
})
export class AppModule {}
