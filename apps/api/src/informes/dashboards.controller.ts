import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiQuery, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  type DashboardDetalleLegado,
  type DashboardListadoLegado,
  DashboardsService,
  idDeRuta,
} from '@erp/domain/informes';
import { entradaLaravel, phpEntero, responderJsonPhp } from '@erp/shared';

/** Dashboards dinámicos (módulo informes). Mantiene las URLs de apipos. */
@ApiTags('Dashboards')
@ApiSecurity('DolApiKey')
@Controller('api.php/informes/dashboarddinamico/dashboards')
@UseGuards(ApiKeyGuard)
export class DashboardsController {
  constructor(private readonly dashboards: DashboardsService) {}

  /** Portado de DashboardController@dashboards (apipos). */
  @Get()
  @ApiOperation({ summary: 'Dashboards propios de user_id y los publicos' })
  @ApiQuery({ name: 'user_id', required: false })
  @ApiResponse({ status: 200, description: '{ total, dashboards: [...] }' })
  listar(
    @Query('user_id') idUsuario: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<{ total: number; dashboards: DashboardListadoLegado[] }> {
    // (int) $request->query('user_id', 0)
    return this.dashboards.listar(phpEntero(idUsuario ?? 0), usuario);
  }

  /** Portado de DashboardController@datos (apipos). */
  @Post('datos')
  @HttpCode(200)
  @ApiOperation({ summary: 'Datos de los widgets de un dashboard (SQL en solo lectura)' })
  async datos(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.dashboards.datos(entradaLaravel(q, c), usuario));
  }

  /** Portado de DashboardController@detalle (apipos). */
  @Get(':id')
  @ApiOperation({ summary: 'Metadatos y tabs de un dashboard' })
  @ApiResponse({ status: 404, description: '{ "error": "Dashboard no encontrado" }' })
  detalle(
    @Param('id') id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<DashboardDetalleLegado> {
    return this.dashboards.detalle(idDeRuta(id), usuario);
  }
}
