import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type ConfigCostoVentasProductos,
  type ResumenVentasFila,
  ResumenVentasService,
  type TotalesVentasProductos,
  type ConfigCostoVentasProductosMes,
  type DiaVentaProductoMes,
  type ExplicacionMargen,
  type FacturaDeFilaCliente,
  type TotalesVentasProductosMes,
  type VentaProductoMesFila,
  VentasProductosMesService,
  type TotalesVentasCliente,
  type VentaClienteFila,
  VentasClienteService,
  type VentaProductoFila,
  VentasProductosService,
} from '@erp/domain/informes';

const PARAMETROS_EJEMPLO = {
  fechaDesde: '2026-11-01',
  fechaHasta: '2026-11-30',
  usuarios: [],
  categorias: [],
  centrosCosto: [],
};

/** Informes de ventas de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: informes de ventas')
@Controller('web/informes/ventas')
@UseGuards(SesionWebGuard)
export class InformesVentasWebController {
  constructor(
    private readonly resumen: ResumenVentasService,
    private readonly productos: VentasProductosService,
    private readonly clientes: VentasClienteService,
    private readonly porMes: VentasProductosMesService,
  ) {}

  @Post('resumen/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_resumen_ventas')
  @ApiOperation({ summary: 'Resumen de ventas por año y mes (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'anio', descendente: true },
        filtros: [{ campo: 'anio', operador: 'igual', valores: [2026] }],
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ anio, mes, mesNombre, cantidadFacturas, totalFacturado, promedioFactura }], total } (montos como texto decimal)',
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consultaResumen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ResumenVentasFila[]; total: number }> {
    return this.resumen.consultar(actor.entity, cuerpo);
  }

  @Post('productos/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({
    summary: 'Ventas de productos del periodo con costo y margen (grilla + totales del pie)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'total', descendente: true },
        filtros: [{ campo: 'nombre', operador: 'contiene', valores: ['leche'] }],
        parametros: PARAMETROS_EJEMPLO,
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ id, ref, nombre, servicio, cantidad, precioPromedio, total, totalSinIva, costoPromedio, cmv, cmvSinIva, margenValor, margenPorcentaje, descuentoMaximo }], total, totales: { total, totalSinIva, cmv, cmvSinIva, margen } }',
  })
  @ApiResponse({
    status: 400,
    description: '{ error: "Consulta inválida (…)." } o { error: "Parámetros inválidos (…)." }',
  })
  consultaProductos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: VentaProductoFila[]; total: number; totales: TotalesVentasProductos }> {
    return this.productos.consultar(actor.entity, cuerpo);
  }

  @Post('productos/explicar')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({ summary: '"¿Cómo se calculó?" del margen de un producto en Ventas de productos' })
  @ApiBody({ schema: { example: { idProducto: 6927, parametros: PARAMETROS_EJEMPLO } } })
  @ApiResponse({ status: 400, description: '{ error: "Falta el producto." }' })
  explicarProductos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ExplicacionMargen> {
    return this.productos.explicar(actor.entity, cuerpo);
  }

  @Get('productos/costo')
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({
    summary:
      'Fuente del costo configurada para Ventas de productos, opciones, IVA y fórmula del margen',
  })
  configCostoProductos(): Promise<ConfigCostoVentasProductos> {
    return this.productos.configCosto();
  }

  @Post('productos/costo')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({
    summary: 'Cambia la fuente del costo y su IVA de Ventas de productos (para todos los usuarios)',
  })
  @ApiBody({ schema: { example: { fuente: 'pmp', iva: 'sin' } } })
  guardarCostoProductos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ConfigCostoVentasProductos> {
    return this.productos.guardarConfigCosto(actor.entity, cuerpo);
  }

  @Post('clientes/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_compras_cliente')
  @ApiOperation({
    summary: 'Ventas por cliente: cliente × producto del periodo (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'total', descendente: true },
        filtros: [{ campo: 'cliente', operador: 'contiene', valores: ['consumidor'] }],
        parametros: {
          fechaDesde: '2026-11-01',
          fechaHasta: '2026-11-30',
          categorias: [],
          centrosCosto: [],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idTercero, nit, cliente, idProducto, referencia, producto, servicio, refFactura, idFactura, nFacturas, usuarioApertura, fechaVenta, cantVenta, ventaBruta, descuento, ventaNeta, iva, total }], total, totales: { ventaBruta, ventaNeta, iva, total } }',
  })
  consultaClientes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: VentaClienteFila[]; total: number; totales: TotalesVentasCliente }> {
    return this.clientes.consultar(actor.entity, cuerpo);
  }

  @Post('clientes/facturas')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_compras_cliente')
  @ApiOperation({
    summary: 'Facturas que suman una fila de Ventas por cliente (mismos parámetros y filtros)',
  })
  @ApiBody({
    schema: {
      example: {
        idTercero: 1,
        idProducto: 6927,
        filtros: [],
        parametros: { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' },
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Falta el cliente o el producto." }' })
  facturasCliente(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<FacturaDeFilaCliente[]> {
    return this.clientes.facturasDeFila(actor.entity, cuerpo);
  }

  @Post('productos-mes/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({
    summary:
      'Ventas de productos por mes: cliente × producto con costo y rentabilidad (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'rentabilidad', descendente: false },
        filtros: [],
        parametros: { ...PARAMETROS_EJEMPLO, modoRentabilidad: 'pct' },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idCliente, cliente, nit, idProducto, refProducto, producto, valorAntesImpuesto, impuesto, valorTotal, costo, costoSinIva, rentabilidad, margenValor, descuentoMaximo }], total, totales: { valorAntesImpuesto, impuesto, valorTotal, costo, costoSinIva } }',
  })
  consultaProductosMes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{
    filas: VentaProductoMesFila[];
    total: number;
    totales: TotalesVentasProductosMes;
  }> {
    return this.porMes.consultar(actor.entity, cuerpo);
  }

  @Post('productos-mes/dias')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({ summary: 'Detalle por día de una fila cliente × producto de Ventas por mes' })
  @ApiBody({
    schema: { example: { idCliente: 2, idProducto: 6927, parametros: PARAMETROS_EJEMPLO } },
  })
  @ApiResponse({ status: 400, description: '{ error: "Falta el cliente o el producto." }' })
  diasProductosMes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<DiaVentaProductoMes[]> {
    return this.porMes.detalleDiario(actor.entity, cuerpo);
  }

  @Post('productos-mes/explicar')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({
    summary:
      '"¿Cómo se calculó?" de la rentabilidad de una fila cliente × producto de Ventas por mes',
  })
  @ApiBody({
    schema: { example: { idCliente: 2, idProducto: 6927, parametros: PARAMETROS_EJEMPLO } },
  })
  @ApiResponse({ status: 400, description: '{ error: "Falta el producto." }' })
  explicarProductosMes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ExplicacionMargen> {
    return this.porMes.explicar(actor.entity, cuerpo);
  }

  @Get('productos-mes/costo')
  @PermisoWeb('informes.informes.ver_informe_ventas_productos')
  @ApiOperation({ summary: 'Fuente del costo configurada para Ventas por mes, opciones e IVA' })
  configCostoProductosMes(): Promise<ConfigCostoVentasProductosMes> {
    return this.porMes.configCosto();
  }

  @Post('productos-mes/costo')
  @HttpCode(200)
  @PermisoWeb('informes.informes.export_informe_ventas_productos')
  @ApiOperation({
    summary:
      'Cambia la fuente del costo y su IVA de Ventas por mes (permiso de exportar, como en el ERP clásico)',
  })
  @ApiBody({ schema: { example: { fuente: 'pmp', iva: 'sin' } } })
  guardarCostoProductosMes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ConfigCostoVentasProductosMes> {
    return this.porMes.guardarConfigCosto(actor.entity, cuerpo);
  }
}
