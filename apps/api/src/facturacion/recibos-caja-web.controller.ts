import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import type { CorreoEncolado, PreparacionCorreo } from '@erp/domain/correo';
import { RecibosCajaDocumentoService, RecibosCajaService } from '@erp/domain/facturacion';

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
  constructor(
    private readonly recibos: RecibosCajaService,
    private readonly documento: RecibosCajaDocumentoService,
  ) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado con grilla del servidor y total del valor filtrado' })
  consulta(@Body() cuerpo: unknown) {
    return this.recibos.consultar(cuerpo);
  }

  @Post('consulta/resumen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Indicadores (KPI) del listado de recibos con los filtros de la grilla',
  })
  resumen(@Body() cuerpo: unknown) {
    return this.recibos.resumen(cuerpo);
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

  @Get(':id/pdf')
  @ApiOperation({
    summary: 'PDF del recibo de caja (papel LETTER|LEGAL, copias 1|2, cuenta 0|1, detalle 0|1)',
  })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: Record<string, unknown>,
  ): Promise<StreamableFile> {
    const r = await this.documento.pdf(actor, id, consulta);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/correo')
  @ApiOperation({ summary: 'Panel «Enviar por correo» del recibo de caja' })
  prepararCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('plantilla') plantilla?: string,
  ): Promise<PreparacionCorreo> {
    const p = Number(plantilla);
    return this.documento.prepararCorreo(
      actor,
      id,
      plantilla && Number.isInteger(p) && p > 0 ? p : null,
    );
  }

  @Post(':id/correo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Deja el recibo de caja en la cola de correo con su PDF' })
  enviarCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    return this.documento.enviarCorreo(actor, id, cuerpo);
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
