import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type AjusteSalidaFila,
  type ConfigCostoInventario,
  InformesInventarioService,
  type InventarioFila,
  type MercanciaAgotadaFila,
  type ReabastecimientoFila,
  type TotalesAjustesSalida,
  type TotalesInventario,
} from '@erp/domain/informes';

const GRILLA = { desde: 0, cantidad: 50, orden: null, filtros: [] };

/** Informes de inventario de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: informes de inventario')
@Controller('web/informes/inventario')
@UseGuards(SesionWebGuard)
export class InformesInventarioWebController {
  constructor(private readonly informes: InformesInventarioService) {}

  @Post('existencias/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_inventario')
  @ApiOperation({
    summary:
      'Informe Inventario: existencias por producto, almacén y lote, con costo y margen (grilla + totales)',
  })
  @ApiBody({
    schema: { example: { ...GRILLA, parametros: { categorias: [], productos: [] } } },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idProducto, ref, nombre, codigosBarras, categoriaProveedor, idAlmacen, almacen, lote, entradas, salidas, stock, costoUnitario, costoTotal, precioVentaIva, margen, enVenta, enCompra }], total, totales: { precioVentaIva, costoUnitario, costoTotal } }',
  })
  inventario(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: InventarioFila[]; total: number; totales: TotalesInventario }> {
    return this.informes.consultarInventario(actor.entity, cuerpo);
  }

  @Get('existencias/costo')
  @PermisoWeb('informes.informes.ver_informe_inventario')
  @ApiOperation({
    summary: 'Configuración activa del informe Inventario: fuente del costo, IVA y almacenes',
  })
  configCostoInventario(): Promise<ConfigCostoInventario> {
    return this.informes.configCostoInventario();
  }

  @Post('existencias/costo')
  @HttpCode(200)
  @PermisoWeb('informes.informes.export_informe_inventario')
  @ApiOperation({
    summary:
      'Cambia la fuente del costo, el IVA y los almacenes del Inventario (permiso de exportar, como en el ERP clásico)',
  })
  @ApiBody({ schema: { example: { fuente: 'costo', iva: 'sin', almacenes: 'todos' } } })
  guardarCostoInventario(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ConfigCostoInventario> {
    return this.informes.guardarConfigCostoInventario(actor.entity, cuerpo);
  }

  @Get('existencias/productos')
  @PermisoWeb('informes.informes.ver_informe_inventario')
  @ApiOperation({
    summary: 'Selector de productos del informe Inventario (ref, nombre o código de barras; 50)',
  })
  @ApiQuery({ name: 'q', required: false })
  productosInventario(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q: unknown,
  ): Promise<Array<{ id: number; texto: string | null }>> {
    return this.informes.productosInventario(actor.entity, q);
  }

  @Post('mercancia-agotada/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_mercancia_agotada')
  @ApiOperation({
    summary: 'Productos sin stock o en el mínimo de alerta, por almacén y proveedor (grilla)',
  })
  @ApiBody({ schema: { example: GRILLA } })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idProducto, ref, nombre, servicio, stock, idAlmacen, almacen, proveedor, refProveedor, ultimaCompra, ultimaFactura, enVenta, enCompra }], total }',
  })
  mercanciaAgotada(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: MercanciaAgotadaFila[]; total: number }> {
    return this.informes.mercanciaAgotada(actor.entity, cuerpo);
  }

  @Post('reabastecimiento/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_reabastecimiento')
  @ApiOperation({
    summary: 'Por producto: cantidad promedio de compra, días entre compras, última compra y stock',
  })
  @ApiBody({ schema: { example: GRILLA } })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idProducto, ref, nombre, promedioCantidad, promedioDias, ultimaCompra, stock, enVenta, enCompra }], total }',
  })
  reabastecimiento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ReabastecimientoFila[]; total: number }> {
    return this.informes.reabastecimientoProductos(actor.entity, cuerpo);
  }

  @Post('ajustes-salida/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_ajustes_de_salida')
  @ApiOperation({
    summary: 'Movimientos de stock manuales del periodo con su costo (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        ...GRILLA,
        parametros: { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30', usuarios: [] },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: '{ filas: [...], total, totales: { cantidad, costo, valorConIva } }',
  })
  ajustesSalida(
    @Body() cuerpo: unknown,
  ): Promise<{ filas: AjusteSalidaFila[]; total: number; totales: TotalesAjustesSalida }> {
    return this.informes.ajustesSalida(cuerpo);
  }
}
