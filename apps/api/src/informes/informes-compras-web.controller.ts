import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type ComparativoComprasFila,
  type CompraMensualFila,
  type CompraProveedorFila,
  type ConfigMargenComprasProveedor,
  InformesComprasService,
  type ResumenComprasFila,
  type TotalesComparativoCompras,
  type TotalesComprasMensuales,
  type TotalesComprasProveedor,
  type TotalesResumenCompras,
} from '@erp/domain/informes';

const ERRORES_400 = '{ error: "Consulta inválida (…)." } o { error: "Parámetros inválidos (…)." }';

/** Informes de compras de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: informes de compras')
@Controller('web/informes/compras')
@UseGuards(SesionWebGuard)
export class InformesComprasWebController {
  constructor(private readonly compras: InformesComprasService) {}

  @Post('resumen/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_resumen_compras')
  @ApiOperation({ summary: 'Resumen de compras por año y mes (grilla + totales del pie)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'anio', descendente: true },
        filtros: [],
        parametros: { fechaDesde: '2026-01-01', fechaHasta: '2026-12-05', tercero: 12 },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ anio, mes, mesNombre, cantidadFacturas, total, promedio }], total, totales: { cantidadFacturas, total } } (montos como texto decimal)',
  })
  @ApiResponse({ status: 400, description: ERRORES_400 })
  consultaResumen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ResumenComprasFila[]; total: number; totales: TotalesResumenCompras }> {
    return this.compras.consultarResumen(actor.entity, cuerpo);
  }

  @Get('resumen/proveedores')
  @PermisoWeb('informes.informes.ver_informe_resumen_compras')
  @ApiOperation({ summary: 'Proveedores con facturas de compra (selector), máximo 50' })
  @ApiQuery({ name: 'q', required: false })
  proveedoresResumen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q?: string,
  ): Promise<Array<{ id: number; nombre: string }>> {
    return this.compras.proveedores(actor.entity, q);
  }

  @Post('proveedor/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_compras_proveedor')
  @ApiOperation({
    summary: 'Compras por proveedor: proveedor × producto × factura con margen (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fechaCompra', descendente: true },
        filtros: [{ campo: 'proveedor', operador: 'contiene', valores: ['distri'] }],
        parametros: {
          fechaDesde: '2026-01-01',
          fechaHasta: '2026-12-05',
          categorias: [],
          categoriasProveedor: [],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idTercero, nit, proveedor, idProducto, referencia, producto, servicio, idFactura, refFactura, refProveedor, fechaCompra, cantCompra, compraBruta, descuento, compraNeta, iva, total, almacen, centroCosto, precioVenta, margen }], total, totales: { compraBruta, compraNeta, iva, total } }',
  })
  @ApiResponse({ status: 400, description: ERRORES_400 })
  consultaProveedor(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: CompraProveedorFila[]; total: number; totales: TotalesComprasProveedor }> {
    return this.compras.consultarComprasProveedor(actor.entity, cuerpo);
  }

  @Get('proveedor/proveedores')
  @PermisoWeb('informes.informes.ver_informe_compras_proveedor')
  @ApiOperation({ summary: 'Proveedores con facturas de compra (selector), máximo 50' })
  @ApiQuery({ name: 'q', required: false })
  proveedoresProveedor(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q?: string,
  ): Promise<Array<{ id: number; nombre: string }>> {
    return this.compras.proveedores(actor.entity, q);
  }

  @Get('proveedor/margen')
  @PermisoWeb('informes.informes.ver_informe_compras_proveedor')
  @ApiOperation({
    summary: 'Configuración del margen de Compras por proveedor (precio, en pesos o %) y opciones',
  })
  configMargen(): Promise<ConfigMargenComprasProveedor> {
    return this.compras.configMargen();
  }

  @Post('proveedor/margen')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_compras_proveedor')
  @ApiOperation({
    summary:
      'Cambia el precio y la forma del margen de Compras por proveedor (para todos los usuarios)',
  })
  @ApiBody({ schema: { example: { precio: 'ficha', tipo: 'pct' } } })
  guardarMargen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ConfigMargenComprasProveedor> {
    return this.compras.guardarConfigMargen(actor.entity, cuerpo);
  }

  @Post('mensuales/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_compras_proveedor')
  @ApiOperation({
    summary:
      'Compras mensuales por proveedor del año, participación y ponderado (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 100,
        orden: { campo: 'totalAnual', descendente: true },
        filtros: [],
        parametros: { anio: 2026, categorias: [], tipoProveedor: null, centrosCosto: [] },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idProveedor, nit, proveedor, meses: { ene … dic }, totalAnual, porcentajeParticipacion, valorPonderado, porcentajePonderado }], total, totales: { meses, totalAnual, valorPonderado } }',
  })
  @ApiResponse({ status: 400, description: ERRORES_400 })
  consultaMensuales(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: CompraMensualFila[]; total: number; totales: TotalesComprasMensuales }> {
    return this.compras.consultarComprasMensuales(actor.entity, cuerpo);
  }

  @Post('comparativo/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_comparativoComprasYvY')
  @ApiOperation({
    summary: 'Comparativo de compras año vs año por producto o proveedor (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 100,
        orden: { campo: 'variacion', descendente: true },
        filtros: [],
        parametros: {
          modo: 'producto',
          metrica: 'cantidad',
          anios: [2026, 2025],
          meses: [11],
          categorias: [],
          tipoProveedor: null,
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ id, nombre, anios: { "2026": … }, meses: { "2026-11": … }, variacionPorcentual }], total, totales, anios, meses }. Columnas de la grilla: nombre, anio2026, anio2026mes11, variacion.',
  })
  @ApiResponse({ status: 400, description: ERRORES_400 })
  consultaComparativo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{
    filas: ComparativoComprasFila[];
    total: number;
    totales: TotalesComparativoCompras;
    anios: number[];
    meses: number[];
  }> {
    return this.compras.consultarComparativo(actor.entity, cuerpo);
  }
}
