import { Controller, Get, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PermisoWeb, SesionWebGuard } from '@erp/domain/auth';
import { AperturasWebService } from '@erp/domain/pos';

/*
 * Aperturas y cierres de caja del POS (integrospos/backend/cierres/cierres.php y getCierres de
 * CierresApi), con el permiso de integrospos «Aperturas/cierres» (aperturas.read). La API de
 * integros solo exigía una DOLAPIKEY.
 */
@ApiTags('Web: punto de venta')
@Controller('web/pos/aperturas')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrospos.aperturas.read')
export class AperturasWebController {
  constructor(private readonly aperturas: AperturasWebService) {}

  @Get()
  @ApiOperation({ summary: 'Cajas por cajero y día, y sus sesiones, en el rango de fechas' })
  @ApiQuery({ name: 'desde', required: false, example: '2026-12-01' })
  @ApiQuery({ name: 'hasta', required: false, example: '2026-12-07' })
  @ApiResponse({ status: 400, description: '{ error } fechas inválidas o rango de más de un año' })
  lista(@Query('desde') desde?: string, @Query('hasta') hasta?: string) {
    return this.aperturas.lista(desde, hasta);
  }

  @Get(':id/informe')
  @ApiOperation({ summary: 'Informe de cierre de la sesión de caja' })
  @ApiResponse({ status: 404, description: '{ error } apertura inexistente' })
  informe(@Param('id', ParseIntPipe) id: number) {
    return this.aperturas.informe(id);
  }
}
