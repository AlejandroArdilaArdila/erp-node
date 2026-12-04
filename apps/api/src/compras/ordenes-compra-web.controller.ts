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
  type FichaOrdenCompraWeb,
  OrdenesCompraService,
  type TienePermisoCompras,
} from '@erp/domain/compras';
import { archivoDocumento } from '../comun/archivo-documento.js';

/** Órdenes de compra de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: órdenes de compra')
@Controller('web/compras/ordenes')
@UseGuards(SesionWebGuard)
@PermisoWeb('fournisseur.commande.lire')
export class OrdenesCompraWebController {
  constructor(
    private readonly ordenes: OrdenesCompraService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCompras> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de órdenes de compra (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [
          {
            campo: 'estado',
            operador: 'igual',
            valores: ['aprobada', 'pedida', 'recibida_parcial'],
          },
        ],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ordenes.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Get('columnas')
  @ApiOperation({
    summary: 'Columnas del listado además de las de siempre',
  })
  async columnas(@UsuarioActual() actor: UsuarioAutenticado) {
    return (await this.ordenes.columnas(actor, await this.tiene(actor))).columnas;
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ficha: líneas con lo recibido y las precomandas, recepciones, facturas, órdenes de venta e historial',
  })
  @ApiResponse({ status: 404, description: '{ error } no existe o no la puede ver' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaOrdenCompraWeb> {
    return this.ordenes.ficha(actor, id, await this.tiene(actor));
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la orden (documents/fournisseur/commande/<ref>)' })
  async listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.ordenes.listarDocumentos(actor, id, await this.tiene(actor));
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
      await this.ordenes.abrirDocumento(actor, id, nombre, await this.tiene(actor)),
      ver,
    );
  }

  @Get(':id/eventos')
  @ApiOperation({ summary: 'Eventos de la agenda de la orden' })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ) {
    return this.ordenes.eventos(actor, id, consulta, await this.tiene(actor));
  }
}
