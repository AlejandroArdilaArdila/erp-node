import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PermisoWeb, SesionWebGuard } from '@erp/domain/auth';
import {
  ColaTiendaService,
  type PromocionTiendaFila,
  PromocionesTiendaService,
  type ResultadoEnvioCliente,
  type ResumenPromocionesEnviadas,
  type ResumenPromocionesTienda,
} from '@erp/domain/tienda-en-linea';

/** Enviar o borrar en la tienda (permiso "Sincronizar" del módulo integrosecommerce). */
const SINCRONIZAR = 'integrosecommerce.sync';

/** Tienda en línea, promociones (reemplaza custom/integrosecommerce/promociones.php). */
@ApiTags('Web: tienda en línea')
@Controller('web/tienda-en-linea/promociones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrosecommerce.read')
export class PromocionesTiendaWebController {
  constructor(
    private readonly promociones: PromocionesTiendaService,
    private readonly cola: ColaTiendaService,
  ) {}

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

  @Post('enviar')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Enviar ya a la tienda las promociones elegidas (máximo 50)' })
  @ApiBody({ schema: { example: { ids: [3, 7] } } })
  @ApiResponse({ status: 409, description: '{ error } ya hay un envío a la tienda en curso' })
  async enviar(@Body() cuerpo: unknown): Promise<ResumenPromocionesEnviadas> {
    return this.cola.enviarPromocionesAhora(await this.promociones.paraEnviar(cuerpo));
  }

  @Post('enviar-activas')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Enviar ya las activas de descuento porcentual vigentes' })
  enviarActivas(): Promise<ResumenPromocionesEnviadas> {
    return this.cola.enviarPromocionesActivasAhora();
  }

  @Delete(':id/tienda')
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Borrar la promoción de la tienda (los precios se recalculan solos)' })
  async borrar(@Param('id', ParseIntPipe) id: number): Promise<ResultadoEnvioCliente> {
    await this.promociones.paraEnviar({ ids: [id] });
    return this.cola.borrarPromocionAhora(id);
  }
}
