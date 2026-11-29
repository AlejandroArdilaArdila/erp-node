import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiKeyGuard, DirectorioUsuariosService } from '@erp/domain/auth';
import {
  CotizacionesService,
  DomiciliosService,
  type NombresDeUsuarios,
  type RespuestaTransaccionDatafono,
  TransaccionesDatafonoService,
} from '@erp/domain/facturacion';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';

/**
 * Domicilios, transacciones del datáfono y marca de pedido de las
 * cotizaciones. Mantiene las URLs de apipos; todas requieren DOLAPIKEY.
 */
@ApiTags('Facturas')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos')
@UseGuards(ApiKeyGuard)
export class PedidosPosController {
  private readonly nombres: NombresDeUsuarios;

  constructor(
    private readonly domicilios: DomiciliosService,
    private readonly datafono: TransaccionesDatafonoService,
    private readonly cotizaciones: CotizacionesService,
    directorio: DirectorioUsuariosService,
  ) {
    this.nombres = (ids) => directorio.nombresPorIds(ids);
  }

  /** Portado de domicilioController@postPedidoDomicilio (apipos). */
  @Post('pos/ticket/domicilio')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirma una factura del POS como pedido a domicilio' })
  @ApiResponse({ status: 200, description: "{ message: 'Domicilio confirmado', status: 0 }" })
  @ApiResponse({
    status: 401,
    description: 'Datos incompletos, factura inexistente o domicilio ya asignado',
  })
  confirmarDomicilio(@Query() q: unknown, @Body() c: unknown) {
    return this.domicilios.confirmar(entradaLaravel(q, c));
  }

  /** Portado de domicilioController@getDomiciliosPos (apipos). */
  @Post('domicilios/getDomiciliosPos')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado paginado de domicilios (filtros tipo Syncfusion)' })
  @ApiResponse({ status: 200, description: '{ rowData: [...], rowCount }' })
  async listarDomicilios(
    @Query() q: unknown,
    @Body() c: unknown,
    @Res() res: Response,
  ): Promise<void> {
    // total_ttc es (float) en PHP: se escribe como lo haría json_encode.
    responderJsonPhp(res, await this.domicilios.listar(entradaLaravel(q, c), this.nombres));
  }

  /** Portado de TransaccionDatafonoController@registrar (apipos). */
  @Post('pos/registrarTransaccion')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Registra una transacción del datáfono subida desde la cola local del POS',
  })
  @ApiResponse({ status: 201, description: '{ ok: true, id, rowid, fk_facture }' })
  @ApiResponse({ status: 401, description: "Falta 'numero_local' o datos inválidos" })
  registrarTransaccion(
    @Query() q: unknown,
    @Body() c: unknown,
  ): Promise<RespuestaTransaccionDatafono> {
    return this.datafono.registrar(entradaLaravel(q, c));
  }

  /** Portado de FacturacionController@actualizarEnPedido (apipos). */
  @Post('facturepos/actualizarEnPedido')
  @HttpCode(200)
  @ApiOperation({ summary: 'Marca o desmarca una cotización como incluida en un pedido' })
  @ApiResponse({ status: 200, description: '{ ok: true, idFactura, en_pedido: 1 | null }' })
  @ApiResponse({ status: 401, description: 'idFactura vacío, inexistente o que no es borrador' })
  actualizarEnPedido(@Query() q: unknown, @Body() c: unknown) {
    return this.cotizaciones.marcarEnPedido(entradaLaravel(q, c));
  }
}
