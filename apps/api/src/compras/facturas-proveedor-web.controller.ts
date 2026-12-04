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
  type FichaFacturaProveedorWeb,
  FacturasProveedorService,
  type TienePermisoCompras,
} from '@erp/domain/compras';
import { archivoDocumento } from '../comun/archivo-documento.js';

/** Facturas de proveedor de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: facturas de proveedor')
@Controller('web/compras/facturas')
@UseGuards(SesionWebGuard)
@PermisoWeb('fournisseur.facture.lire')
export class FacturasProveedorWebController {
  constructor(
    private readonly facturas: FacturasProveedorService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCompras> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de facturas de proveedor (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['pendiente', 'parcial'] }],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.facturas.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Get('columnas')
  @ApiOperation({
    summary: 'Columnas del listado además de las de siempre (y campos extra de la factura)',
  })
  async columnas(@UsuarioActual() actor: UsuarioAutenticado) {
    return (await this.facturas.columnas(actor, await this.tiene(actor))).columnas;
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ficha: líneas, egresos que la pagan, descuentos, relacionadas, órdenes de compra, DIAN y RADIAN',
  })
  @ApiResponse({ status: 404, description: '{ error } no existe o no la puede ver' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaFacturaProveedorWeb> {
    return this.facturas.ficha(actor, id, await this.tiene(actor));
  }

  @Get(':id/movimientos-contables')
  @ApiOperation({ summary: 'Asiento registrado de la factura en el libro contable' })
  async movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.movimientos(actor, id, await this.tiene(actor));
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la factura (documents/fournisseur/facture/…)' })
  async listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.listarDocumentos(actor, id, await this.tiene(actor));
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
    return archivoDocumento(
      await this.facturas.abrirDocumento(actor, id, nombre, await this.tiene(actor)),
      ver,
    );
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
