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
  type AccionEstado,
  type FichaListaMateriales,
  type ListaMaterialesFila,
  ListasMaterialesEdicionService,
  ListasMaterialesService,
  type OpcionesListaMateriales,
  type ProductoElegible,
} from '@erp/domain/fabricacion';

const CABECERA = {
  etiqueta: 'Canasta de regalo navideña',
  tipo: 0,
  idProducto: 6845,
  cantidad: '1',
  descripcion: null,
  duracion: 900,
  idBodega: 6,
};
const LINEA = {
  idProducto: 6856,
  cantidad: '0.25',
  cantidadCongelada: false,
  sinMovimientoStock: false,
  idUnidad: 32,
};
const ERROR_BORRADOR = {
  status: 409,
  description:
    '{ error: "Solo se pueden … listas en borrador: vuelva la lista a borrador primero." }',
};

/**
 * Listas de materiales de la aplicación web (área Product Manager): listado, ficha y costo (fase
 * 2a) y edición (fase 2b; reemplaza las acciones de bom/bom_card.php del ERP clásico). Ver con
 * bom.read; crear, editar, cambiar de estado y clonar con bom.write; eliminar con bom.delete o,
 * en borrador, con bom.write. API nueva, no el contrato de apipos.
 */
@ApiTags('Web: fabricación')
@Controller('web/fabricacion/listas-materiales')
@UseGuards(SesionWebGuard)
@PermisoWeb('bom.read')
export class ListasMaterialesWebController {
  constructor(
    private readonly listas: ListasMaterialesService,
    private readonly edicion: ListasMaterialesEdicionService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Listado de listas de materiales paginado, filtrado y ordenado (grilla)',
  })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'ref', descendente: false },
        filtros: [
          { campo: 'estado', operador: 'igual', valores: ['1'] },
          { campo: 'producto', operador: 'contiene', valores: ['combo'] },
        ],
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: ListaMaterialesFila[], total }' })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ListaMaterialesFila[]; total: number }> {
    return this.listas.consultar(actor.entity, cuerpo);
  }

  @Get('opciones')
  @PermisoWeb('bom.write')
  @ApiOperation({
    summary: 'Bodegas, unidades y puestos de trabajo elegibles para la lista y sus líneas',
    description:
      'puestos vacío si el módulo de puestos de trabajo está apagado. numeracionDisponible ' +
      'false: el ERP clásico usa otra numeración y las listas se validan allí.',
  })
  opciones(@UsuarioActual() actor: UsuarioAutenticado): Promise<OpcionesListaMateriales> {
    return this.edicion.opciones(actor.entity);
  }

  @Post('productos')
  @HttpCode(200)
  @PermisoWeb('bom.write')
  @ApiOperation({
    summary: 'Buscar productos o servicios para la lista (máximo 30)',
    description:
      'tipo: 0 productos, 1 servicios. fabricables: solo los que se pueden fabricar (producto a ' +
      'fabricar). idLista: no ofrece el producto que fabrica esa lista. Cada producto trae su ' +
      'unidad, su puesto por defecto y las listas que lo fabrican (para usar una lista hija).',
  })
  @ApiBody({ schema: { example: { texto: 'ensamble', tipo: 1, idLista: 3 } } })
  productos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ProductoElegible[]> {
    return this.edicion.buscarProductos(actor.entity, cuerpo);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Ficha: cabecera, productos, servicios y costo',
    description:
      'Costo como el ERP clásico: componentes a precio de costo, PMP o menor precio de proveedor, ' +
      'con la eficiencia (merma) y las sublistas; servicios por horas × tarifa del puesto de ' +
      'trabajo o por la duración del servicio. Un producto que ya no existe sale con ' +
      'existeProducto = false.',
  })
  @ApiResponse({ status: 404, description: '{ error: "La lista de materiales no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaListaMateriales> {
    return this.listas.ficha(actor.entity, id);
  }

  @Post()
  @PermisoWeb('bom.write')
  @ApiOperation({
    summary: 'Crear lista de materiales (borrador)',
    description:
      'Ref provisional (PROV<id>); la definitiva (BOMaamm-nnnn) se toma al validar. tipo: 0 ' +
      'fabricación, 1 desmontaje. cantidad: texto decimal mayor que 0. duracion: segundos.',
  })
  @ApiBody({ schema: { example: CABECERA } })
  @ApiResponse({ status: 400, description: '{ error: "El producto a fabricar no existe." }' })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<FichaListaMateriales> {
    return this.edicion.crear(actor, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('bom.write')
  @ApiOperation({ summary: 'Editar la cabecera de una lista en borrador' })
  @ApiBody({ schema: { example: CABECERA } })
  @ApiResponse(ERROR_BORRADOR)
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaListaMateriales> {
    return this.edicion.editar(actor, id, cuerpo);
  }

  @Post(':id/lineas')
  @PermisoWeb('bom.write')
  @ApiOperation({
    summary: 'Agregar una línea (producto o servicio) a una lista en borrador',
    description:
      'idUnidad omitida: la del producto. idPuesto omitido en un servicio: su puesto por ' +
      'defecto (null: sin puesto). eficiencia (0, 1], por defecto 1. idSublista: una lista que ' +
      'fabrica el producto de la línea. posicion omitida: al final.',
  })
  @ApiBody({ schema: { example: LINEA } })
  @ApiResponse(ERROR_BORRADOR)
  agregarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaListaMateriales> {
    return this.edicion.agregarLinea(actor, id, cuerpo);
  }

  @Put(':id/lineas/:idLinea')
  @PermisoWeb('bom.write')
  @ApiOperation({
    summary: 'Editar una línea de una lista en borrador',
    description: 'Lo omitido se conserva. No cambia el producto ni la lista hija.',
  })
  @ApiBody({ schema: { example: { cantidad: '0.5', idPuesto: 2, posicion: 1 } } })
  @ApiResponse(ERROR_BORRADOR)
  editarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaListaMateriales> {
    return this.edicion.editarLinea(actor, id, idLinea, cuerpo);
  }

  @Delete(':id/lineas/:idLinea')
  @PermisoWeb('bom.write')
  @ApiOperation({ summary: 'Eliminar una línea de una lista en borrador' })
  @ApiResponse(ERROR_BORRADOR)
  eliminarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ): Promise<FichaListaMateriales> {
    return this.edicion.eliminarLinea(actor, id, idLinea);
  }

  @Post(':id/validar')
  @HttpCode(200)
  @PermisoWeb('bom.write')
  @ApiOperation({
    summary: 'Validar una lista en borrador (con al menos una línea)',
    description: 'Una ref provisional toma la siguiente de la numeración (BOMaamm-nnnn).',
  })
  @ApiResponse({
    status: 409,
    description: '{ error: "Agregue al menos una línea antes de validar." }',
  })
  validar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaListaMateriales> {
    return this.estado(actor, id, 'validar');
  }

  @Post(':id/borrador')
  @HttpCode(200)
  @PermisoWeb('bom.write')
  @ApiOperation({ summary: 'Volver a borrador una lista validada' })
  borrador(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaListaMateriales> {
    return this.estado(actor, id, 'borrador');
  }

  @Post(':id/desactivar')
  @HttpCode(200)
  @PermisoWeb('bom.write')
  @ApiOperation({ summary: 'Desactivar (cerrar) una lista validada' })
  desactivar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaListaMateriales> {
    return this.estado(actor, id, 'desactivar');
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @PermisoWeb('bom.write')
  @ApiOperation({ summary: 'Reabrir una lista desactivada (vuelve a validada)' })
  reabrir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaListaMateriales> {
    return this.estado(actor, id, 'reabrir');
  }

  @Post(':id/clonar')
  @PermisoWeb('bom.write')
  @ApiOperation({
    summary: 'Clonar la lista con sus líneas',
    description: 'La copia queda en borrador, con ref provisional y "Copia de" en la etiqueta.',
  })
  clonar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaListaMateriales> {
    return this.edicion.clonar(actor, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Eliminar la lista con sus líneas',
    description:
      'Con bom.delete en cualquier estado; con bom.write solo en borrador. 409 si otra lista ' +
      'la usa como hija o hay órdenes de fabricación hechas con ella.',
  })
  @ApiResponse({
    status: 403,
    description: '{ error: "Solo puede eliminar listas en borrador …" }',
  })
  @ApiResponse({ status: 409, description: '{ error: "No se puede eliminar la lista …", usos }' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    const [escribir, eliminar] = await Promise.all([
      this.sesiones.tienePermiso(actor, 'bom.write'),
      this.sesiones.tienePermiso(actor, 'bom.delete'),
    ]);
    await this.edicion.eliminar(actor, id, { escribir, eliminar });
  }

  private estado(
    actor: UsuarioAutenticado,
    id: number,
    accion: AccionEstado,
  ): Promise<FichaListaMateriales> {
    return this.edicion.cambiarEstado(actor, id, accion);
  }
}
