import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiKeyGuard,
  PermisoGuard,
  RequierePermiso,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  DetalleFacturaService,
  ListadoFacturasService,
  NotasCreditoService,
} from '@erp/domain/facturacion';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';
import { FuentesFacturacion } from './fuentes-facturacion.js';

/** Facturas del POS: listado, detalle y notas crédito. Mantiene las URLs de apipos. */
@ApiTags('Facturacion')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos')
@UseGuards(ApiKeyGuard, PermisoGuard)
export class FacturasPosController {
  constructor(
    private readonly detalle: DetalleFacturaService,
    private readonly notasCredito: NotasCreditoService,
    private readonly listado: ListadoFacturasService,
    private readonly fuentes: FuentesFacturacion,
  ) {}

  /** Portado de FacturacionController@detalleFactura (apipos). */
  @Post('facturepos/detalleFactura')
  @HttpCode(200)
  @RequierePermiso({
    perms: 'backend',
    subperms: 'read',
    mensaje: 'Este usuario no tiene permisos para esta accion',
  })
  @ApiOperation({ summary: 'Detalle completo de una factura (items, impuestos, QR/CUFE, puntos)' })
  @ApiResponse({ status: 401, description: 'Sin permiso, sin idFacture/ref o factura inexistente' })
  async detalleFactura(
    @Query() q: unknown,
    @Body() c: unknown,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.detalle.detalle(entradaLaravel(q, c), this.fuentes.detalle));
  }

  /** Portado de NotaCreditoController@crearApp (apipos). */
  @Post('facturepos/cancelarfactura')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Crea una nota crédito (sp_pos_nota_credito_crear) y responde su detalle',
  })
  @ApiResponse({ status: 400, description: 'El procedimiento no creó la nota: su resultado' })
  @ApiResponse({ status: 500, description: '{ status: 0, message } error del procedimiento' })
  async cancelarFactura(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.notasCredito.crear(entradaLaravel(q, c), usuario.id, this.fuentes.detalle),
    );
  }

  /**
   * Portado de FacturacionController@listarFacturasApp (apipos): las tres
   * rutas usan el mismo listado con filtros distintos.
   */
  @Post(['facturepos/facturesPerUser', 'facturepos/facturesPerProduct', 'pos/factures/list'])
  @HttpCode(200)
  @ApiOperation({
    summary: 'Facturas y notas crédito del POS con filtros (vendedor, cliente, caja, producto)',
  })
  @ApiResponse({
    status: 200,
    description: '{ rows, pages, factures } o { rows: 0, factures: [], mensaje }',
  })
  @ApiResponse({ status: 403, description: 'byUser de otro usuario sin ser administrador' })
  async listar(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.listado.listar(entradaLaravel(q, c), usuario, this.fuentes.listado),
    );
  }
}
