import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type CategoriaInforme,
  ComparativoVentasService,
  type ResultadoComparativoVentas,
  type TotalesVentasMensualesCliente,
  type VentaMensualClienteFila,
  VentasMensualesClienteService,
} from '@erp/domain/informes';

/**
 * Comparativo de ventas año vs año y Ventas mensuales por cliente de la aplicación web (apps/web,
 * ADR 0009). Solo consulta; la exportación sigue en Dolibarr.
 */
@ApiTags('Web: informes de ventas')
@Controller('web/informes/ventas')
@UseGuards(SesionWebGuard)
export class InformesVentasComparativosWebController {
  constructor(
    private readonly comparativo: ComparativoVentasService,
    private readonly mensuales: VentasMensualesClienteService,
  ) {}

  @Post('comparativo-anual/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_comparativoVentasYvY')
  @ApiOperation({
    summary: 'Comparativo de ventas año vs año por cliente o producto (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'variacion', descendente: true },
        filtros: [{ campo: 'anio2026', operador: 'mayor', valores: [0] }],
        parametros: {
          modo: 'cliente',
          metrica: 'monto',
          anios: [2026, 2025],
          meses: [11],
          categorias: [],
          tipoCliente: null,
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ id, nombre, anio2026, anio2026Mes11, …, variacion }], total, totales: { anio2026, …, variacion }, anios, meses, modo, metrica } (valores como texto decimal; variacion null = "Nuevo")',
  })
  @ApiResponse({
    status: 400,
    description: '{ error: "Consulta inválida (…)." } o { error: "Parámetros inválidos (…)." }',
  })
  consultaComparativo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoComparativoVentas> {
    return this.comparativo.consultar(actor.entity, cuerpo);
  }

  @Get('comparativo-anual/categorias')
  @PermisoWeb('informes.informes.ver_informe_comparativoVentasYvY')
  @ApiOperation({ summary: 'Categorías de cliente para el filtro del comparativo' })
  categoriasComparativo(@UsuarioActual() actor: UsuarioAutenticado): Promise<CategoriaInforme[]> {
    return this.comparativo.categorias(actor.entity);
  }

  @Post('mensuales-cliente/consulta')
  @HttpCode(200)
  @PermisoWeb('informes.informes.ver_informe_compras_cliente')
  @ApiOperation({
    summary:
      'Ventas mensuales por cliente: total con IVA por mes, % de participación y ponderado (grilla + totales)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'total', descendente: true },
        filtros: [{ campo: 'cliente', operador: 'contiene', valores: ['consumidor'] }],
        parametros: {
          modo: 'anio',
          anio: 2026,
          categorias: [],
          tipoCliente: null,
          centrosCosto: [],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description:
      '{ filas: [{ idTercero, nit, cliente, ene, …, dic, total, porcentajeParticipacion, valorPonderado, porcentajePonderado }], total, totales: { ene, …, dic, total, valorPonderado } }',
  })
  @ApiResponse({
    status: 400,
    description: '{ error: "Consulta inválida (…)." } o { error: "Parámetros inválidos (…)." }',
  })
  consultaMensuales(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{
    filas: VentaMensualClienteFila[];
    total: number;
    totales: TotalesVentasMensualesCliente;
  }> {
    return this.mensuales.consultar(actor.entity, cuerpo);
  }

  @Get('mensuales-cliente/categorias')
  @PermisoWeb('informes.informes.ver_informe_compras_cliente')
  @ApiOperation({
    summary: 'Categorías de producto para el filtro de Ventas mensuales por cliente',
  })
  categoriasMensuales(@UsuarioActual() actor: UsuarioAutenticado): Promise<CategoriaInforme[]> {
    return this.mensuales.categorias(actor.entity);
  }
}
