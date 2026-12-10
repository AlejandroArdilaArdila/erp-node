import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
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
import { BodegaService, type TienePermisoBodega } from '@erp/domain/bodega';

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
}
