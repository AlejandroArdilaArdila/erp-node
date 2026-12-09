import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type ConfigMargenRentabilidad,
  type FormaMargen,
  type IngresoClienteFila,
  InformesRentabilidadService,
  type MargenProductoFila,
  type OpcionSelector,
  type TotalesIngresos,
  type TotalesUtilidad,
  type UtilidadFila,
} from '@erp/domain/informes';

const UTILIDAD = 'informes.informes.ver_informe_utilidad_factura';
const MARGEN = 'informes.informes.ver_informe_margen_producto';
const INGRESOS = 'informes.informes.ver_informe_ingresos_cliente';
const ERRORES_400 = '{ error: "Consulta inválida (…)." } o { error: "Parámetros inválidos (…)." }';

/**
 * Informes de rentabilidad de la aplicación web (apps/web, ADR 0009): Utilidad real, Margen por
 * producto e Ingresos por cliente. Solo consulta; la configuración del margen se cambia y el Excel
 * se exporta en Dolibarr.
 */
@ApiTags('Web: informes de rentabilidad')
@Controller('web/informes/rentabilidad')
@UseGuards(SesionWebGuard)
export class InformesRentabilidadWebController {
  constructor(private readonly informes: InformesRentabilidadService) {}

  @Post('utilidad/consulta')
  @HttpCode(200)
  @PermisoWeb(UTILIDAD)
  @ApiOperation({
    summary:
      'Utilidad real (venta − costo de productos − costos vinculados) por factura, cliente, producto, categoría o mes',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'utilidad', descendente: true },
        filtros: [],
        parametros: {
          fechaDesde: '2026-11-01',
          fechaHasta: '2026-11-30',
          agrupacion: 'factura',
          soloConCostos: false,
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ id, clave, descripcion, fecha, facturas, venta, costoProductos, costosVinculados, utilidad, margen }], total, totales: { venta, costoProductos, costosVinculados, utilidad, margen }, forma } (montos como texto decimal)',
  })
  @ApiResponse({ status: 400, description: ERRORES_400 })
  consultaUtilidad(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{
    filas: UtilidadFila[];
    total: number;
    totales: TotalesUtilidad;
    forma: FormaMargen;
  }> {
    return this.informes.consultarUtilidad(actor.entity, cuerpo);
  }

  @Get('utilidad/margen')
  @PermisoWeb(UTILIDAD)
  @ApiOperation({ summary: 'Fuente del costo y forma del margen configuradas para Utilidad real' })
  configUtilidad(): Promise<ConfigMargenRentabilidad> {
    return this.informes.configMargen('utilidad');
  }

  @Post('utilidad/margen')
  @HttpCode(200)
  @PermisoWeb(UTILIDAD)
  @ApiOperation({
    summary:
      'Cambia la fuente del costo y la forma del margen de Utilidad real (para todos los usuarios)',
  })
  @ApiBody({ schema: { example: { fuente: 'venta', forma: 'pct' } } })
  guardarUtilidad(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ConfigMargenRentabilidad> {
    return this.informes.guardarConfigMargen('utilidad', actor.entity, cuerpo);
  }

  @Get('utilidad/terceros')
  @PermisoWeb(UTILIDAD)
  @ApiOperation({ summary: 'Selector de clientes con facturas (50)' })
  @ApiQuery({ name: 'q', required: false })
  tercerosUtilidad(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q: unknown,
  ): Promise<OpcionSelector[]> {
    return this.informes.terceros(actor.entity, q);
  }

  @Post('margen-producto/consulta')
  @HttpCode(200)
  @PermisoWeb(MARGEN)
  @ApiOperation({ summary: 'Margen por producto: una fila por línea de factura (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [{ campo: 'producto', operador: 'contiene', valores: ['leche'] }],
        parametros: {
          fechaDesde: '2026-01-01',
          fechaHasta: '2026-11-30',
          categorias: [],
          tipos: [0],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idLinea, idFactura, idProducto, idTercero, ref, producto, factura, tipo, fecha, cliente, cantidad, tasaIva, precioVenta, valorIva, precioVentaIva, precioCompra, precioCompraIva, margen }], total, forma }',
  })
  @ApiResponse({ status: 400, description: ERRORES_400 })
  consultaMargen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: MargenProductoFila[]; total: number; forma: FormaMargen }> {
    return this.informes.consultarMargen(actor.entity, cuerpo);
  }

  @Get('margen-producto/margen')
  @PermisoWeb(MARGEN)
  @ApiOperation({
    summary: 'Fuente del costo y forma del margen configuradas para Margen por producto',
  })
  configMargen(): Promise<ConfigMargenRentabilidad> {
    return this.informes.configMargen('margen');
  }

  @Post('margen-producto/margen')
  @HttpCode(200)
  @PermisoWeb(MARGEN)
  @ApiOperation({
    summary:
      'Cambia la fuente del costo y la forma del margen de Margen por producto (para todos los usuarios)',
  })
  @ApiBody({ schema: { example: { fuente: 'venta', forma: 'valor' } } })
  guardarMargen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ConfigMargenRentabilidad> {
    return this.informes.guardarConfigMargen('margen', actor.entity, cuerpo);
  }

  @Get('margen-producto/terceros')
  @PermisoWeb(MARGEN)
  @ApiOperation({ summary: 'Selector de clientes con facturas (50)' })
  @ApiQuery({ name: 'q', required: false })
  tercerosMargen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q: unknown,
  ): Promise<OpcionSelector[]> {
    return this.informes.terceros(actor.entity, q);
  }

  @Get('margen-producto/productos')
  @PermisoWeb(MARGEN)
  @ApiOperation({ summary: 'Selector de productos y servicios por ref. o nombre (50)' })
  @ApiQuery({ name: 'q', required: false })
  productosMargen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q: unknown,
  ): Promise<OpcionSelector[]> {
    return this.informes.productos(actor.entity, q);
  }

  @Get('margen-producto/categorias')
  @PermisoWeb(MARGEN)
  @ApiOperation({
    summary: 'Selector de categorías de producto (50, más las subcategorías de PROVEEDORES)',
  })
  @ApiQuery({ name: 'q', required: false })
  categoriasMargen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q: unknown,
  ): Promise<OpcionSelector[]> {
    return this.informes.categorias(actor.entity, q);
  }

  @Post('ingresos-cliente/consulta')
  @HttpCode(200)
  @PermisoWeb(INGRESOS)
  @ApiOperation({
    summary: 'Ingresos por cliente y comercial, por cliente o por comercial (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'ingreso', descendente: true },
        filtros: [],
        parametros: {
          fechaDesde: '2026-11-01',
          fechaHasta: '2026-11-30',
          agrupacion: 'clienteComercial',
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idCliente, cliente, idComercial, comercial, facturas, ingreso, ingresoSinIva }], total, totales: { ingreso, ingresoSinIva, facturas } }',
  })
  @ApiResponse({ status: 400, description: ERRORES_400 })
  consultaIngresos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: IngresoClienteFila[]; total: number; totales: TotalesIngresos }> {
    return this.informes.consultarIngresos(actor.entity, cuerpo);
  }
}
