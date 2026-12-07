import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { RecibosCajaService } from '@erp/domain/facturacion';

/**
 * Recibos de caja de la aplicación web: listado, ficha, clientes para cobrar y anular borradores.
 * Permiso de integros "Recibos de caja" (integros.recibos.write). El cobro en sí es
 * POST web/facturas/pagos (permiso facture.paiement).
 */
@ApiTags('Web: recibos de caja')
@Controller('web/recibos')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.recibos.write')
export class RecibosCajaWebController {
  constructor(private readonly recibos: RecibosCajaService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado con grilla del servidor y total del valor filtrado' })
  consulta(@Body() cuerpo: unknown) {
    return this.recibos.consultar(cuerpo);
  }

  @Get('clientes')
  @ApiOperation({ summary: 'Buscar cliente activo (?q= nombre, NIT o código) para cobrar' })
  clientes(@Query('q') q: string = '') {
    return this.recibos.clientes(q);
  }

  @Get('de-factura/:id')
  @ApiOperation({ summary: 'Recibos de caja que abonan una factura de venta (con lo aplicado)' })
  deFactura(@Param('id', ParseIntPipe) id: number) {
    return this.recibos.deFactura(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha: medios de pago, facturas abonadas, líneas y asiento' })
  ficha(@Param('id', ParseIntPipe) id: number) {
    return this.recibos.ficha(id);
  }

  @Post(':id/anular')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anular un borrador (los validados, por ahora en integros)' })
  anular(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.recibos.anularBorrador(actor, id);
  }
}
