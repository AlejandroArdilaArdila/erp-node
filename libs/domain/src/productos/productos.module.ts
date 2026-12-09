import { CambiosPrecioRepositorio } from './cambios-precio.repositorio.js';
import { CambiosPrecioService } from './cambios-precio.service.js';
import { DocumentosModule } from '@erp/domain/documentos';
import { FacturacionModule } from '@erp/domain/facturacion';
import { PromocionesWebRepositorio } from './promociones-web.repositorio.js';
import { PromocionesWebService } from './promociones-web.service.js';
import { PromocionesEstadoRepositorio } from './promociones-estado.repositorio.js';
import { PromocionesEstadoService } from './promociones-estado.service.js';
import { PromocionesAuditoriaRepositorio } from './promociones-auditoria.repositorio.js';
import { PromocionesAuditoriaService } from './promociones-auditoria.service.js';
import { PromocionesParametrosRepositorio } from './promociones-parametros.repositorio.js';
import { PromocionesParametrosService } from './promociones-parametros.service.js';
import { PromocionesProductosRepositorio } from './promociones-productos.repositorio.js';
import { PromocionesProductosService } from './promociones-productos.service.js';
import { PromocionesTercerosRepositorio } from './promociones-terceros.repositorio.js';
import { PromocionesTercerosService } from './promociones-terceros.service.js';
import { TiempoRealModule } from '@erp/domain/tiempo-real';
import { PestanasProductoService } from './pestanas-producto.service.js';
import { FichaProductoRepositorio } from './ficha-producto.repositorio.js';
import { FichaProductoService } from './ficha-producto.service.js';
import { ListadoProductosRepositorio } from './listado-productos.repositorio.js';
import { ListadoProductosService } from './listado-productos.service.js';
import { PreciosEventoRepositorio } from './precios-evento.repositorio.js';
import { PreciosEventoService } from './precios-evento.service.js';
import { ResumenCierreProductosRepositorio } from './resumen-cierre-productos.repositorio.js';
import { ResumenCierreProductosService } from './resumen-cierre-productos.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { InventarioModule } from '@erp/domain/inventario';
import { TercerosModule } from '@erp/domain/terceros';
import { ProductosClienteRepositorio } from './productos-cliente.repositorio.js';
import { ProductosClienteService } from './productos-cliente.service.js';
import { CatalogoPosRepositorio } from './catalogo-pos.repositorio.js';
import { CatalogoPosService } from './catalogo-pos.service.js';
import { RegistroProductosRepositorio } from './registro-productos.repositorio.js';
import { RegistroProductosService } from './registro-productos.service.js';
import { PromocionesRepositorio } from './promociones.repositorio.js';
import { PromocionesService } from './promociones.service.js';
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
  imports: [
    AuthModule,
    ConfiguracionModule,
    DocumentosModule,
    FacturacionModule,
    TercerosModule,
    InventarioModule,
    TiempoRealModule,
  ],
  providers: [
    ResumenCierreProductosRepositorio,
    ResumenCierreProductosService,
    FichaProductoRepositorio,
    FichaProductoService,
    CambiosPrecioRepositorio,
    CambiosPrecioService,
    PestanasProductoService,
    ListadoProductosRepositorio,
    ListadoProductosService,
    CategoriasRepositorio,
    CategoriasService,
    CodigosOperativosRepositorio,
    CodigosOperativosService,
    ProductosRepositorio,
    ProductosService,
    CatalogoPosRepositorio,
    CatalogoPosService,
    PromocionesRepositorio,
    PromocionesService,
    PromocionesWebRepositorio,
    PromocionesWebService,
    PromocionesEstadoRepositorio,
    PromocionesEstadoService,
    PromocionesAuditoriaRepositorio,
    PromocionesAuditoriaService,
    PromocionesParametrosRepositorio,
    PromocionesParametrosService,
    PromocionesProductosRepositorio,
    PromocionesProductosService,
    PromocionesTercerosRepositorio,
    PromocionesTercerosService,
    RegistroProductosRepositorio,
    RegistroProductosService,
    ProductosClienteRepositorio,
    ProductosClienteService,
    PreciosEventoRepositorio,
    PreciosEventoService,
  ],
  exports: [
    ResumenCierreProductosService,
    PromocionesTercerosService,
    PromocionesWebService,
    PromocionesEstadoService,
    PromocionesParametrosService,
    PromocionesProductosService,
    FichaProductoService,
    CambiosPrecioService,
    PestanasProductoService,
    ListadoProductosService,
    CategoriasService,
    CodigosOperativosService,
    ProductosService,
    CatalogoPosService,
    PromocionesService,
    RegistroProductosService,
    ProductosClienteService,
    PreciosEventoService,
  ],
})
export class ProductosModule {}
