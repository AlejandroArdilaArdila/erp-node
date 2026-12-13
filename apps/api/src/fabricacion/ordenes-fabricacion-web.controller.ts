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
  type AccionEstadoOrden,
  type FichaOrdenFabricacion,
  type OpcionesOrdenFabricacion,
  type OrdenFabricacionFila,
  OrdenesFabricacionProduccionService,
  OrdenesFabricacionService,
  type PanelProduccion,
} from '@erp/domain/fabricacion';

const CABECERA = {
  idLista: 3,
  cantidad: '10',
  idBodega: 6,
  etiqueta: 'Canastas para la temporada',
  idTercero: null,
  idProyecto: null,
  inicioPrevisto: '2026-12-15 08:00',
  finPrevisto: '2026-12-16 18:00',
  notaPublica: null,
  notaPrivada: null,
};
const ERROR_BORRADOR = {
  status: 409,
  description:
    '{ error: "Solo se pueden … órdenes en borrador: vuelva la orden a borrador primero." }',
};

/**
 * Órdenes de fabricación de la aplicación web, fase 4a (área Product Manager; reemplaza mrp/mo_list,
 * mo_card y la parte sin stock de mo_production del ERP clásico). Ver con mrp.read; crear,
 * editar, cambiar de estado y clonar con mrp.write; eliminar con mrp.delete o, en borrador, con
 * mrp.write. Fase 4b: consumir y producir (mueve stock) con mrp.write; anular un consumo o una
 * producción (devuelve el stock) y eliminar líneas desde la producción con mrp.delete, como el
 * ERP clásico. El costo de lo producido solo se acepta con bom.read.
 */
@ApiTags('Web: fabricación')
@Controller('web/fabricacion/ordenes')
@UseGuards(SesionWebGuard)
@PermisoWeb('mrp.read')
export class OrdenesFabricacionWebController {
  constructor(
    private readonly ordenes: OrdenesFabricacionService,
    private readonly produccion: OrdenesFabricacionProduccionService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de órdenes de fabricación paginado, filtrado y ordenado' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'creado', descendente: true },
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['1', '2'] }],
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: OrdenFabricacionFila[], total }' })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: OrdenFabricacionFila[]; total: number }> {
    return this.ordenes.consultar(actor.entity, cuerpo);
  }

  @Get('opciones')
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Bodegas, listas validadas, proyectos y puestos elegibles para la orden',
    description:
      'proyectos / puestos vacíos si el módulo está apagado. numeracionDisponible false: el ' +
      'ERP clásico usa otra numeración y las órdenes se validan allí.',
  })
  opciones(@UsuarioActual() actor: UsuarioAutenticado): Promise<OpcionesOrdenFabricacion> {
    return this.ordenes.opciones(actor.entity);
  }

  @Post('productos')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Buscar productos o servicios para una línea libre (máximo 30)',
    description: 'tipo: 0 productos, 1 servicios; omitido: los dos.',
  })
  @ApiBody({ schema: { example: { texto: 'cinta', tipo: 0 } } })
  productos(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ordenes.buscarProductos(actor.entity, cuerpo);
  }

  @Post('terceros')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({ summary: 'Buscar terceros activos para la orden (máximo 30)' })
  @ApiBody({ schema: { example: { texto: 'distribuidora' } } })
  terceros(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ordenes.buscarTerceros(actor.entity, cuerpo);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Ficha: cabecera, líneas a consumir / a producir y movimientos',
    description:
      'Cada línea trae lo ya consumido o producido (hecho). movimientos: los consumos y la ' +
      'producción registrados (solo lectura en esta fase).',
  })
  @ApiResponse({ status: 404, description: '{ error: "La orden de fabricación no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.ficha(actor.entity, id);
  }

  @Post()
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Crear orden de fabricación (borrador)',
    description:
      'Con idLista: el producto y el tipo son los de la lista (validada) y las líneas se ' +
      'generan desde ella escaladas a la cantidad. Sin lista: idProducto obligatorio y solo la ' +
      'línea a producir. Ref provisional (PROV<id>); la definitiva (MOaamm-nnnn) al validar.',
  })
  @ApiBody({ schema: { example: CABECERA } })
  @ApiResponse({
    status: 400,
    description: '{ error: "La lista de materiales … no está validada." }',
  })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.crear(actor, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Editar la cabecera de una orden en borrador',
    description:
      'Otra cantidad escala las líneas no fijas. Otra lista, producto o tipo genera las líneas ' +
      'de nuevo.',
  })
  @ApiBody({ schema: { example: CABECERA } })
  @ApiResponse(ERROR_BORRADOR)
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.editar(actor, id, cuerpo);
  }

  @Post(':id/regenerar')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({ summary: 'Generar de nuevo las líneas desde la lista (borrador)' })
  @ApiResponse(ERROR_BORRADOR)
  regenerar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.regenerar(actor, id);
  }

  @Post(':id/lineas')
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Agregar una línea libre a consumir o a producir (borrador)',
    description:
      'Servicio: sin movimiento de stock, su puesto por defecto (idPuesto null: sin puesto) y, ' +
      'si se omite la cantidad, su duración. 409 si el producto ya está con el mismo rol.',
  })
  @ApiBody({ schema: { example: { rol: 'toconsume', idProducto: 6856, cantidad: '2' } } })
  @ApiResponse(ERROR_BORRADOR)
  agregarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.agregarLinea(actor, id, cuerpo);
  }

  @Put(':id/lineas/:idLinea')
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Editar cantidad, bodega (a producir) o puesto (servicio) de una línea (borrador)',
  })
  @ApiBody({ schema: { example: { cantidad: '3.5' } } })
  @ApiResponse(ERROR_BORRADOR)
  editarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.editarLinea(actor, id, idLinea, cuerpo);
  }

  @Delete(':id/lineas/:idLinea')
  @PermisoWeb('mrp.write')
  @ApiOperation({ summary: 'Eliminar una línea sin consumos ni producción (borrador)' })
  @ApiResponse(ERROR_BORRADOR)
  eliminarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.eliminarLinea(actor, id, idLinea);
  }

  // ── Fase 4b: consumir y producir ────────────────────────────────────────────────────────────

  @Get(':id/produccion')
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Panel de producción: pendiente, bodega y costo propuestos por línea',
    description:
      'Con la orden validada o en curso se puede consumir y producir (puedeProducir). El costo ' +
      'propuesto solo viene con bom.read.',
  })
  async panel(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PanelProduccion> {
    return this.produccion.panel(
      actor.entity,
      id,
      await this.sesiones.tienePermiso(actor, 'bom.read'),
    );
  }

  @Post(':id/produccion')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Consumir y producir (mueve stock)',
    description:
      'Un movimiento de stock por cantidad (consumo: salida; producción: entrada con costo) y la ' +
      'orden queda en curso, o producida si cerrarAutomaticamente y todo alcanzó su cantidad. ' +
      '"Consumir y producir todo" son las cantidades pendientes de cada línea. Todo en una ' +
      'transacción. 409 si la orden no está validada ni en curso, falta stock configurado como ' +
      'obligatorio o el producto va por lotes.',
  })
  @ApiBody({
    schema: {
      example: {
        consumos: [{ idLinea: 41, cantidad: '20', idBodega: 6 }],
        producciones: [{ idLinea: 40, cantidad: '10', idBodega: 6, precio: '83200' }],
        etiqueta: 'Producción de MO2612-0007',
        cerrarAutomaticamente: true,
      },
    },
  })
  async consumirYProducir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaOrdenFabricacion> {
    return this.produccion.consumirYProducir(
      actor,
      id,
      cuerpo,
      await this.sesiones.tienePermiso(actor, 'bom.read'),
    );
  }

  @Post(':id/produccion/lineas')
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Agregar una línea a consumir o a producir a una orden validada o en curso',
    description: '409 si el producto ya está en la orden con el mismo rol (se consumiría doble).',
  })
  @ApiBody({ schema: { example: { rol: 'toconsume', idProducto: 6834, cantidad: '2' } } })
  agregarLineaProduccion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.agregarLinea(actor, id, cuerpo, true);
  }

  @Delete(':id/produccion/lineas/:idLinea')
  @PermisoWeb('mrp.delete')
  @ApiOperation({
    summary: 'Eliminar una línea a consumir o a producir sin consumos ni producción',
    description: '409 si ya tiene consumos o producción: anúlelos primero.',
  })
  eliminarLineaPlaneada(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.produccion.eliminarLineaPlaneada(actor, id, idLinea);
  }

  @Delete(':id/produccion/registros/:idLinea')
  @PermisoWeb('mrp.delete')
  @ApiOperation({
    summary: 'Anular un consumo o una producción registrados (devuelve el stock)',
    description:
      'Un consumo se revierte con una entrada y una producción con una salida, a precio 0 (el PMP ' +
      'no cambia). El estado de la orden no cambia.',
  })
  anular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.produccion.anular(actor, id, idLinea);
  }

  @Post(':id/cerrar')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({ summary: 'Cerrar (producida) una orden validada o en curso que ya produjo' })
  cerrar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.produccion.cerrar(actor, id);
  }

  @Post(':id/produccion/cancelar')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Cancelar la orden devolviendo el stock de lo consumido y producido',
    description:
      'Como "anular consumos y producción" al cancelar en el ERP clásico: revierte cada consumo ' +
      '(entrada) y producción (salida) a precio 0, borra esas filas y deja la orden cancelada.',
  })
  cancelarDevolviendo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.produccion.cancelarDevolviendo(actor, id);
  }

  @Post(':id/validar')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Validar una orden en borrador (con al menos una línea)',
    description: 'Una ref provisional toma la siguiente de la numeración (MOaamm-nnnn).',
  })
  validar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.estado(actor, id, 'validar');
  }

  @Post(':id/borrador')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({ summary: 'Volver a borrador una orden validada sin consumos ni producción' })
  borrador(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.estado(actor, id, 'borrador');
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({ summary: 'Cancelar una orden validada o en curso (no anula consumos)' })
  cancelar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.estado(actor, id, 'cancelar');
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Reabrir una orden producida o cancelada',
    description: 'Queda validada, o en curso si ya tiene consumos o producción.',
  })
  reabrir(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.estado(actor, id, 'reabrir');
  }

  @Post(':id/clonar')
  @PermisoWeb('mrp.write')
  @ApiOperation({
    summary: 'Clonar la orden con sus líneas a consumir / a producir',
    description: 'La copia queda en borrador, con ref provisional y "Copia de" en la etiqueta.',
  })
  clonar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.clonar(actor, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Eliminar la orden con sus líneas',
    description:
      'Con mrp.delete en cualquier estado; con mrp.write solo en borrador. 409 si tiene ' +
      'consumos o producción, u órdenes hijas.',
  })
  @ApiResponse({
    status: 403,
    description: '{ error: "Solo puede eliminar órdenes en borrador …" }',
  })
  @ApiResponse({ status: 409, description: '{ error: "No se puede eliminar la orden …" }' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    const [escribir, eliminar] = await Promise.all([
      this.sesiones.tienePermiso(actor, 'mrp.write'),
      this.sesiones.tienePermiso(actor, 'mrp.delete'),
    ]);
    await this.ordenes.eliminar(actor, id, { escribir, eliminar });
  }

  private estado(
    actor: UsuarioAutenticado,
    id: number,
    accion: AccionEstadoOrden,
  ): Promise<FichaOrdenFabricacion> {
    return this.ordenes.cambiarEstado(actor, id, accion);
  }
}
