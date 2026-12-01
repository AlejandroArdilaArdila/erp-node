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
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type FacturaFila,
  FacturasWebService,
  type PagoRegistrado,
  PagosFacturasService,
  type FichaFacturaWeb,
  type TienePermisoFactura,
} from '@erp/domain/facturacion';

/** Facturas de venta de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: facturas de venta')
@Controller('web/facturas')
@UseGuards(SesionWebGuard)
@PermisoWeb('facture.lire')
export class FacturasWebController {
  constructor(
    private readonly facturas: FacturasWebService,
    private readonly pagos: PagosFacturasService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoFactura> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de facturas de venta (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [{ campo: 'estadoDian', operador: 'igual', valores: ['rechazada'] }],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: FacturaFila[]; total: number }> {
    return this.facturas.consultar(actor.entity, cuerpo);
  }

  @Get('pagos/opciones')
  @ApiOperation({
    summary: 'Para registrar un pago: facturas pendientes del cliente, cuentas y modos de pago',
  })
  opcionesPago(@UsuarioActual() actor: UsuarioAutenticado, @Query('tercero') tercero?: string) {
    return this.pagos.opciones(actor, Number(tercero) || 0);
  }

  @Post('pagos')
  @ApiOperation({
    summary:
      'Registrar el pago de facturas con su recibo de caja y asiento (facture.paiement; como integros)',
  })
  @ApiBody({
    schema: {
      example: {
        facturas: [{ id: 3641, valor: '10450' }],
        idCuenta: 12,
        modo: 'LIQ',
        fecha: '2026-12-01',
        numero: '',
        nota: 'Abono',
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: '{ error } contabilidad no habilitada, valor mayor que lo pendiente…',
  })
  async registrarPago(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<PagoRegistrado> {
    const tiene = await this.tiene(actor);
    return this.pagos.registrar(actor, cuerpo, tiene('facture.paiement'));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de la factura: líneas, pagos, notas crédito y estado DIAN' })
  @ApiResponse({ status: 404, description: '{ error: "La factura no existe." }' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaFacturaWeb> {
    return this.facturas.ficha(actor, id, await this.tiene(actor));
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'PDF de la factura validada' })
  @ApiResponse({ status: 409, description: '{ error } factura en borrador' })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const r = await this.facturas.pdf(actor, id);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la factura (documents/facture/<ref>)' })
  listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.listarDocumentos(actor, id);
  }

  @Get(':id/documentos/:nombre')
  @ApiOperation({ summary: 'Descargar un documento' })
  async descargarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
  ): Promise<StreamableFile> {
    const d = await this.facturas.abrirDocumento(actor, id, nombre);
    return new StreamableFile(d.flujo, {
      type: 'application/octet-stream',
      length: d.tamano,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(d.nombre)}`,
    });
  }

  @Get(':id/eventos')
  @ApiOperation({ summary: 'Eventos de la agenda de la factura' })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ) {
    return this.facturas.eventos(actor, id, consulta, await this.tiene(actor));
  }
}
