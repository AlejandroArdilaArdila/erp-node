import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Patch,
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
import {
  AlmacenadosBodegaService,
  type ArchivoCargue,
  BodegaService,
  CargueRemisionesService,
  ConteoBodegaService,
  InformesBodegaService,
  RecepcionesBodegaService,
  RemisionesAccionesService,
  RemisionesBodegaService,
  RemisionesEdicionService,
  SalidasBodegaService,
  type TienePermisoBodega,
  type TipoRemision,
} from '@erp/domain/bodega';

const EJEMPLO_PASILLO = {
  idAlmacen: 2,
  codigo: 'A',
  tipo: 'Secos',
  capacidad: 500,
  color: '#0d6efd',
  rackIzquierdo: true,
  rackDerecho: true,
};

/**
 * Bodega (EWM) · Diseño de la bodega (reemplaza custom/integrosewm/src/pasillos/pasillosform.php):
 * pasillos de cada almacén en el plano, sus racks y las categorías de rack. Ver exige «Ver gestión
 * de bodegas»; cambiar, además «Gestionar pasillos» (lo revisa el servicio).
 */
@ApiTags('Web: bodega (EWM)')
@Controller('web/bodega')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrosewm')
export class BodegaWebController {
  constructor(
    private readonly bodega: BodegaService,
    private readonly recepciones: RecepcionesBodegaService,
    private readonly almacenados: AlmacenadosBodegaService,
    private readonly salidas: SalidasBodegaService,
    private readonly informes: InformesBodegaService,
    private readonly conteo: ConteoBodegaService,
    private readonly remisiones: RemisionesBodegaService,
    private readonly accionesRemision: RemisionesAccionesService,
    private readonly edicionRemision: RemisionesEdicionService,
    private readonly cargue: CargueRemisionesService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoBodega> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get('diseno')
  @ApiOperation({
    summary: 'Almacenes, categorías de rack y pasillos (con racks y lo ubicado) de un almacén',
  })
  async vista(@UsuarioActual() actor: UsuarioAutenticado, @Query('almacen') almacen?: string) {
    const id = almacen && /^\d+$/.test(almacen) ? Number(almacen) : null;
    return this.bodega.vista(actor, await this.tiene(actor), id);
  }

  @Post('pasillos')
  @ApiOperation({ summary: 'Crea un pasillo' })
  @ApiBody({ schema: { example: EJEMPLO_PASILLO } })
  @ApiResponse({ status: 409, description: '{ error: "Ya hay un pasillo A en el almacén…" }' })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.bodega.guardarPasillo(actor, await this.tiene(actor), null, cuerpo);
  }

  @Put('pasillos/:id')
  @ApiOperation({ summary: 'Cambia un pasillo (al quitar un lado se borra su rack si está vacío)' })
  @ApiBody({ schema: { example: EJEMPLO_PASILLO } })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.bodega.guardarPasillo(actor, await this.tiene(actor), id, cuerpo);
  }

  @Patch('pasillos/:id/posicion')
  @ApiOperation({ summary: 'Mueve o gira el pasillo en el plano' })
  @ApiBody({ schema: { example: { left: 120, top: 80, angle: 90 } } })
  async mover(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.bodega.moverPasillo(actor, await this.tiene(actor), id, cuerpo);
  }

  @Delete('pasillos/:id')
  @ApiOperation({ summary: 'Elimina un pasillo vacío con sus racks' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bodega.eliminarPasillo(actor, await this.tiene(actor), id);
  }

  @Put('pasillos/:id/racks')
  @ApiOperation({ summary: 'Configura los racks del pasillo (izquierdo y derecho)' })
  @ApiBody({
    schema: {
      example: {
        izquierdo: { niveles: 4, estibas: 10, capacidad: 400, idCategoria: 1 },
        derecho: null,
      },
    },
  })
  async racks(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.bodega.guardarRacks(actor, await this.tiene(actor), id, cuerpo);
  }

  @Post('categorias')
  @ApiOperation({ summary: 'Crea una categoría de rack' })
  @ApiBody({ schema: { example: { nombre: 'Refrigerados' } } })
  async crearCategoria(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.bodega.guardarCategoria(actor, await this.tiene(actor), null, cuerpo);
  }

  @Put('categorias/:id')
  @ApiOperation({ summary: 'Renombra, activa o inactiva una categoría de rack' })
  @ApiBody({ schema: { example: { nombre: 'Refrigerados', activa: false } } })
  async editarCategoria(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.bodega.guardarCategoria(actor, await this.tiene(actor), id, cuerpo);
  }

  @Get('pasillos/:id/posiciones')
  @ApiOperation({ summary: 'Racks del pasillo con lo ubicado en cada posición (nivel, estiba)' })
  async posiciones(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.recepciones.posiciones(actor, await this.tiene(actor), id);
  }

  @Get('recepciones')
  @ApiOperation({ summary: 'Facturas de compra con mercancía por ubicar en la bodega' })
  async facturasPendientes(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.recepciones.facturasPendientes(actor, await this.tiene(actor));
  }

  @Get('recepciones/:idFactura')
  @ApiOperation({ summary: 'Líneas de la factura con lo pendiente de ubicar' })
  async recepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idFactura', ParseIntPipe) idFactura: number,
  ) {
    return this.recepciones.recepcion(actor, await this.tiene(actor), idFactura);
  }

  @Post('recepciones/:idFactura')
  @ApiOperation({
    summary: 'Ubica mercancía de la factura en posiciones de la bodega (no mueve el stock)',
  })
  @ApiBody({
    schema: {
      example: { asignaciones: [{ idLinea: 1, idRack: 3, nivel: 1, estiba: 2, cantidad: 10 }] },
    },
  })
  @ApiResponse({ status: 409, description: '{ error: "Una línea tiene 5 unidades por ubicar…" }' })
  async recibir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idFactura', ParseIntPipe) idFactura: number,
    @Body() cuerpo: unknown,
  ) {
    return this.recepciones.recibir(actor, await this.tiene(actor), idFactura, cuerpo);
  }

  @Get('almacenados')
  @ApiOperation({ summary: 'Lo ubicado en los racks de un almacén (posición, producto y lote)' })
  async listarAlmacenados(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('almacen', ParseIntPipe) almacen: number,
  ) {
    return this.almacenados.almacenados(actor, await this.tiene(actor), almacen);
  }

  @Post('almacenados/movimientos')
  @ApiOperation({ summary: 'Mueve producto de una posición a otra del mismo almacén' })
  @ApiBody({
    schema: {
      example: { movimientos: [{ idUbicacion: 5, idRack: 12, nivel: 2, estiba: 1, cantidad: 10 }] },
    },
  })
  @ApiResponse({ status: 409, description: '{ error: "En pasillo A, nivel 1, estiba 2 hay 5…" }' })
  async moverProductos(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.almacenados.mover(actor, await this.tiene(actor), cuerpo);
  }

  @Get('salidas')
  @ApiOperation({ summary: 'Remisiones de salida validadas por despachar de la bodega' })
  async remisionesPorDespachar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.salidas.remisiones(actor, await this.tiene(actor));
  }

  @Get('salidas/:id')
  @ApiOperation({ summary: 'Productos de la remisión y las posiciones donde están' })
  async salida(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.salidas.detalle(actor, await this.tiene(actor), id);
  }

  @Post('salidas/:id')
  @ApiOperation({
    summary: 'Despacha la remisión sacando su mercancía de las posiciones (no mueve el stock)',
  })
  @ApiBody({ schema: { example: { tomas: [{ clave: '15-0', idUbicacion: 5, cantidad: 3 }] } } })
  @ApiResponse({ status: 409, description: '{ error: "Un producto de la remisión pide 4…" }' })
  async despachar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.salidas.despachar(actor, await this.tiene(actor), id, cuerpo);
  }

  @Get('existencias')
  @ApiOperation({ summary: 'Informe de existencias: lo ubicado en cada posición de la bodega' })
  async existencias(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.informes.existencias(actor, await this.tiene(actor));
  }

  @Get('movimientos')
  @ApiOperation({
    summary: 'Movimientos de la bodega entre dos fechas (AAAA-MM-DD; por defecto, el mes actual)',
  })
  async movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.informes.movimientos(actor, await this.tiene(actor), desde, hasta);
  }

  @Get('conteos')
  @ApiOperation({ summary: 'Lo ubicado en el almacén para contarlo (inventario de bodega)' })
  async posicionesConteo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('almacen', ParseIntPipe) almacen: number,
  ) {
    return this.conteo.posiciones(actor, await this.tiene(actor), almacen);
  }

  @Post('conteos')
  @ApiOperation({
    summary: 'Ajusta lo ubicado en cada posición a lo contado (no mueve el stock del almacén)',
  })
  @ApiBody({ schema: { example: { ajustes: [{ idUbicacion: 5, sistema: 12, contado: 10 }] } } })
  @ApiResponse({ status: 409, description: '{ error: "…la cantidad cambió mientras contaba…" }' })
  async ajustarConteo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.conteo.ajustar(actor, await this.tiene(actor), cuerpo);
  }

  @Get('remisiones/cargue/plantilla')
  @ApiOperation({ summary: 'Plantilla de Excel para cargar una remisión de salida' })
  plantillaCargue(): StreamableFile {
    const contenido = this.cargue.plantilla();
    return new StreamableFile(contenido, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="plantilla_cargue_remision.xlsx"',
      length: contenido.length,
    });
  }

  @Get('remisiones/cargue/opciones')
  @ApiOperation({ summary: 'Condiciones y modos de pago para la remisión cargada' })
  async opcionesCargue(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.cargue.opciones(actor, await this.tiene(actor));
  }

  @Post('remisiones/cargue')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Cargar una remisión de salida desde Excel ("archivo"): sin confirmar devuelve la revisión; ' +
      'con confirmar=1 (e idCondicion, idModo, refTercero, notaPublica) crea el borrador',
  })
  @ApiResponse({
    status: 400,
    description: '{ error } archivo ilegible, sin cliente o sin productos',
  })
  @ApiResponse({ status: 403, description: '{ error } sin «Cargue de remisiones»' })
  async cargarRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: Record<string, unknown> | undefined,
    @UploadedFile() archivo: ArchivoCargue,
  ) {
    const tiene = await this.tiene(actor);
    const c = cuerpo?.confirmar;
    return c === '1' || c === 'true'
      ? this.cargue.guardar(actor, tiene, archivo, cuerpo)
      : this.cargue.leer(actor, tiene, archivo);
  }

  @Get('remisiones/:tipo')
  @ApiOperation({
    summary:
      'Remisiones de salida o de entrada entre dos fechas (AAAA-MM-DD; por defecto, el mes actual)',
  })
  async listadoRemisiones(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.remisiones.listado(actor, await this.tiene(actor), tipo, desde, hasta);
  }

  @Get('remisiones/:tipo/opciones')
  @ApiOperation({ summary: 'Condiciones y modos de pago activos para crear o editar remisiones' })
  async opcionesRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
  ) {
    return this.edicionRemision.opciones(actor, await this.tiene(actor), tipo);
  }

  @Get('remisiones/:tipo/terceros')
  @ApiOperation({
    summary: 'Clientes (salida) o proveedores (entrada) activos por nombre o documento',
  })
  async tercerosRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Query('q') q?: string,
  ) {
    return this.edicionRemision.buscarTerceros(actor, await this.tiene(actor), tipo, q);
  }

  @Get('remisiones/:tipo/productos')
  @ApiOperation({ summary: 'Productos por ref, nombre o código de barras para una línea' })
  async productosRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Query('q') q?: string,
  ) {
    return this.edicionRemision.buscarProductos(actor, await this.tiene(actor), tipo, q);
  }

  @Get('remisiones/:tipo/productos/:idProducto/lotes')
  @ApiOperation({ summary: 'Lotes con existencia del producto, los que vencen primero arriba' })
  async lotesRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('idProducto', ParseIntPipe) idProducto: number,
  ) {
    return this.edicionRemision.lotes(actor, await this.tiene(actor), tipo, idProducto);
  }

  @Post('remisiones/:tipo')
  @ApiOperation({ summary: 'Crea una remisión en borrador «(PROVn)»' })
  @ApiBody({
    schema: {
      example: {
        idTercero: 2,
        fecha: '2026-12-10',
        refTercero: 'OC-1',
        idCondicion: 2,
        idModo: 4,
        notaPublica: '',
        notaPrivada: '',
      },
    },
  })
  async crearRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Body() cuerpo: unknown,
  ) {
    return this.edicionRemision.crear(actor, await this.tiene(actor), tipo, cuerpo);
  }

  @Put('remisiones/:tipo/:id')
  @ApiOperation({ summary: 'Cambia la cabecera de una remisión en borrador' })
  async cambiarRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    await this.edicionRemision.cambiarCabecera(actor, await this.tiene(actor), tipo, id, cuerpo);
    return { ok: true };
  }

  @Post('remisiones/:tipo/:id/lineas')
  @ApiOperation({ summary: 'Agrega un producto a la remisión en borrador' })
  @ApiBody({
    schema: {
      example: {
        idProducto: 101,
        cantidad: '3',
        precio: '1000',
        iva: '19',
        descuento: '10',
        lotes: [{ idLote: 40, cantidad: '3' }],
      },
    },
  })
  async agregarLineaRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicionRemision.agregarLinea(actor, await this.tiene(actor), tipo, id, cuerpo);
  }

  @Put('remisiones/:tipo/:id/lineas/:idLinea')
  @ApiOperation({ summary: 'Cambia una línea de la remisión en borrador' })
  async cambiarLineaRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
    @Body() cuerpo: unknown,
  ) {
    const tiene = await this.tiene(actor);
    await this.edicionRemision.cambiarLinea(actor, tiene, tipo, id, idLinea, cuerpo);
    return { ok: true };
  }

  @Delete('remisiones/:tipo/:id/lineas/:idLinea')
  @ApiOperation({ summary: 'Quita una línea de la remisión en borrador' })
  async eliminarLineaRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ) {
    await this.edicionRemision.eliminarLinea(actor, await this.tiene(actor), tipo, id, idLinea);
    return { ok: true };
  }

  @Get('remisiones/:tipo/:id')
  @ApiOperation({ summary: 'Ficha de una remisión con sus líneas y lotes' })
  async fichaRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.remisiones.ficha(actor, await this.tiene(actor), tipo, id);
  }

  @Post('remisiones/:tipo/:id/validar')
  @ApiOperation({ summary: 'Valida el borrador: toma el número con la máscara de remisiones' })
  @ApiResponse({
    status: 409,
    description: '{ error: "Agregue al menos una línea antes de validar." }',
  })
  async validarRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.accionesRemision.validar(actor, await this.tiene(actor), tipo, id);
  }

  @Delete('remisiones/:tipo/:id')
  @ApiOperation({ summary: 'Elimina una remisión en borrador con sus líneas' })
  async eliminarRemision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', new ParseEnumPipe(['salida', 'entrada'])) tipo: TipoRemision,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.accionesRemision.eliminar(actor, await this.tiene(actor), tipo, id);
  }
}
