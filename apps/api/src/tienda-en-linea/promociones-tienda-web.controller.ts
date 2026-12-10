import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermisoWeb, SesionWebGuard } from '@erp/domain/auth';
import {
  type PromocionTiendaFila,
  PromocionesTiendaService,
  type ResumenPromocionesTienda,
} from '@erp/domain/tienda-en-linea';

/**
 * Tienda en línea, promociones (reemplaza la consulta de custom/integrosecommerce/promociones.php;
 * enviar y borrar de la tienda siguen en el ERP actual).
 */
@ApiTags('Web: tienda en línea')
@Controller('web/tienda-en-linea/promociones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrosecommerce.read')
export class PromocionesTiendaWebController {
  constructor(private readonly promociones: PromocionesTiendaService) {}

  @Get('resumen')
  @ApiOperation({ summary: 'Pendientes de envío, enviadas, con error y activas que se envían' })
  resumen(): Promise<ResumenPromocionesTienda & { envioManual: boolean }> {
    return this.promociones.resumen();
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Promociones de integros y su estado en la tienda (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['pendiente'] }],
      },
    },
  })
  consulta(@Body() cuerpo: unknown): Promise<{ filas: PromocionTiendaFila[]; total: number }> {
    return this.promociones.consultar(cuerpo);
  }
}
