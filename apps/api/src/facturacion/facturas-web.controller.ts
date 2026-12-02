import { archivoDocumento } from '../comun/archivo-documento.js';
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
  type CostosUtilidadFactura,
  FacturaContableWebService,
  type FacturaFila,
  FacturasWebService,
  type MovimientosFactura,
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
    private readonly contable: FacturaContableWebService,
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
  @ApiOperation({
    summary: 'Descargar un documento (?ver=1: vista previa de imágenes, PDF y texto)',
  })
  async descargarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.facturas.abrirDocumento(actor, id, nombre), ver);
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

  @Get(':id/movimientos-contables')
  @ApiOperation({
    summary:
      'Movimientos contables: el asiento registrado o, sin contabilizar, la vista previa del asiento',
  })
  movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<MovimientosFactura> {
    return this.contable.movimientos(actor, id);
  }

  @Get(':id/costos')
  @ApiOperation({ summary: 'Costos vinculados y utilidad (integros.costosfactura.read)' })
  async costos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<CostosUtilidadFactura> {
    return this.contable.costos(actor, id, await this.tiene(actor));
  }
}
