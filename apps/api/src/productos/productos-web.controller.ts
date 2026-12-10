import { archivoDocumento } from '../comun/archivo-documento.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';
import {
  type CatalogosProducto,
  type EliminableProducto,
  FichaProductoService,
  ListadoProductosService,
  PestanasProductoService,
  type PreciosProducto,
  type ProductoFicha,
  type ProductoFila,
  type TienePermisoProducto,
} from '@erp/domain/productos';

/** Productos de la aplicación web (apps/web, ADR 0009). API nueva, no el contrato de apipos. */
@ApiTags('Web: productos')
@Controller('web/productos')
@UseGuards(SesionWebGuard)
@PermisoWeb('produit.lire')
export class ProductosWebController {
  constructor(
    private readonly listado: ListadoProductosService,
    private readonly fichas: FichaProductoService,
    private readonly pestanas: PestanasProductoService,
    private readonly sesiones: SesionWebService,
  ) {}

  /** Permisos de quien consulta (notas y documentos editables, agenda propia o de todos). */
  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoProducto> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de productos paginado, filtrado y ordenado (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'nombre', descendente: false },
        filtros: [
          { campo: 'nombre', operador: 'contiene', valores: ['arroz'] },
          { campo: 'enVenta', operador: 'igual', valores: ['1'] },
          { campo: 'precioVenta', operador: 'mayorIgual', valores: [1000] },
        ],
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: ProductoFila[], total }' })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ProductoFila[]; total: number }> {
    return this.listado.consultar(actor.entity, cuerpo);
  }

  @Get('catalogos')
  @ApiOperation({ summary: 'Plantillas contables (con su IVA), categorías y bodegas' })
  catalogos(@UsuarioActual() actor: UsuarioAutenticado): Promise<CatalogosProducto> {
    return this.fichas.catalogos(actor);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha del producto (un servicio exige además service.lire)' })
  @ApiResponse({ status: 404, description: '{ error: "El producto no existe." }' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ProductoFicha> {
    return this.fichas.ficha(actor, id, await this.tiene(actor));
  }

  @Post()
  @PermisoWeb('produit.creer')
  @ApiOperation({ summary: 'Crear producto (con su precio de venta con IVA)' })
  @ApiBody({
    schema: {
      example: {
        ref: '25200',
        nombre: 'Arroz Diana 500 g',
        idPlantilla: 15,
        precioVenta: '3500',
        codigosBarras: ['7702511000014'],
        idsCategorias: [12],
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } ref o código de barras repetido' })
  async crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ProductoFicha> {
    return this.fichas.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Put(':id')
  @PermisoWeb('produit.creer')
  @ApiOperation({ summary: 'Editar producto (el precio se cambia en la pestaña Precios)' })
  @ApiResponse({
    status: 409,
    description: '{ error } ref o código repetido, o convertir en servicio con existencias',
  })
  @ApiResponse({ status: 403, description: '{ error } un servicio exige service.creer' })
  async actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ProductoFicha> {
    return this.fichas.actualizar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id/eliminable')
  @PermisoWeb('produit.supprimer')
  @ApiOperation({ summary: '¿Se puede eliminar? (no debe usarse en documentos ni movimientos)' })
  async eliminable(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<EliminableProducto> {
    return this.fichas.eliminable(actor, id, await this.tiene(actor));
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('produit.supprimer')
  @ApiOperation({ summary: 'Eliminar producto sin uso (409 con el motivo si se usa)' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.fichas.eliminar(actor, id, await this.tiene(actor));
  }

  // ── Precios ─────────────────────────────────────────────────────────────────────────────

  @Get(':id/precios')
  @ApiOperation({ summary: 'Precio vigente, base del margen, reglas e historial de precios' })
  async precios(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ): Promise<PreciosProducto> {
    return this.fichas.precios(actor, id, consulta, await this.tiene(actor));
  }

  @Put(':id/precio')
  @PermisoWeb('produit.creer')
  @ApiOperation({
    summary: 'Cambiar el precio de venta con IVA (redondeo de integros, historial y aviso al POS)',
  })
  @ApiBody({ schema: { example: { precioVenta: '10950', precioMinimo: '10000', margen: '18.5' } } })
  @ApiResponse({ status: 400, description: '{ error } mínimo mayor que el precio, margen máximo…' })
  @ApiResponse({ status: 409, description: '{ error } multiprecios o precio por almacén' })
  async cambiarPrecio(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ProductoFicha> {
    return this.fichas.cambiarPrecio(actor, id, cuerpo, await this.tiene(actor));
  }

  // ── Notas, documentos y eventos ─────────────────────────────────────────────────────────

  @Get(':id/notas')
  @ApiOperation({ summary: 'Notas pública y privada del producto' })
  async notas(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.pestanas.notas(actor, id, await this.tiene(actor));
  }

  @Put(':id/notas')
  @ApiOperation({ summary: 'Guardar notas (produit.creer)' })
  @ApiBody({ schema: { example: { publica: 'Presentación de 500 g', privada: null } } })
  async guardarNotas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.pestanas.guardarNotas(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id/eventos')
  @ApiOperation({
    summary: 'Eventos de la agenda del producto (sin agenda.allactions.read, solo los propios)',
  })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ) {
    return this.pestanas.eventos(actor, id, consulta, await this.tiene(actor));
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos y fotos del producto (documents/produit/<ref>)' })
  async documentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pestanas.listarDocumentos(actor, id, await this.tiene(actor));
  }

  @Post(':id/documentos')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Subir un documento o foto (campo "archivo"); una foto se reenvía a la tienda y POS',
  })
  @ApiResponse({ status: 409, description: '{ error: "Ya existe un documento …" }' })
  @ApiResponse({ status: 413, description: 'Archivo demasiado grande' })
  async subirDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.pestanas.subirDocumento(actor, id, archivo, await this.tiene(actor));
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
      await this.pestanas.abrirDocumento(actor, id, nombre, await this.tiene(actor)),
      ver,
    );
  }

  @Delete(':id/documentos/:nombre')
  @ApiOperation({ summary: 'Eliminar un documento' })
  async eliminarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
  ) {
    return this.pestanas.eliminarDocumento(actor, id, nombre, await this.tiene(actor));
  }
}
