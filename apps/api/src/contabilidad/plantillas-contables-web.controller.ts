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
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { PlantillasContablesService } from '@erp/domain/contabilidad';

/** Id opcional en la query (?plantilla=12); cualquier otra cosa = todas. */
function idOpcional(v: string | undefined): number | null {
  return v && /^\d+$/.test(v) ? Number(v) : null;
}

/**
 * Plantillas contables en la aplicación web (reemplaza plantillas_conf.php y plantillas_form.php).
 * Ver: integros.configuracion.write (el menú de integros); escribir:
 * integros.plantillacontable.write; clonar: .clonar; eliminar: .delete.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/plantillas')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.configuracion.write')
export class PlantillasContablesWebController {
  constructor(private readonly plantillas: PlantillasContablesService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Plantillas (paginadas, filtradas y ordenadas)' })
  @ApiResponse({ status: 400, description: '{ error } consulta inválida' })
  consulta(@Body() cuerpo: unknown) {
    return this.plantillas.consultar(cuerpo);
  }

  @Post('historial')
  @HttpCode(200)
  @ApiOperation({ summary: 'Historial de cambios (?plantilla=id para una sola)' })
  historial(@Body() cuerpo: unknown, @Query('plantilla') plantilla: string | undefined) {
    return this.plantillas.historial(cuerpo, idOpcional(plantilla));
  }

  @Get('catalogos')
  @ApiOperation({ summary: 'Tipos de documento, tipos de contribuyente y roles contables' })
  catalogos() {
    return this.plantillas.catalogos();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Plantilla con sus líneas' })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  ficha(@Param('id', ParseIntPipe) id: number) {
    return this.plantillas.ficha(id);
  }

  @Post()
  @PermisoWeb('integros.plantillacontable.write')
  @ApiOperation({ summary: 'Crear una plantilla ({ ref })' })
  @ApiResponse({ status: 409, description: '{ error } referencia en uso' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.plantillas.crear(a, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('integros.plantillacontable.write')
  @ApiOperation({ summary: 'Cambiar la referencia ({ ref })' })
  renombrar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.plantillas.renombrar(a, id, cuerpo);
  }

  @Post(':id/clonar')
  @PermisoWeb('integros.plantillacontable.clonar')
  @ApiOperation({ summary: 'Clonar con todas sus líneas ({ ref } de la copia)' })
  clonar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.plantillas.clonar(a, id, cuerpo);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('integros.plantillacontable.delete')
  @ApiOperation({ summary: 'Eliminar una plantilla que ningún producto usa' })
  @ApiResponse({ status: 409, description: '{ error } la usan productos' })
  async eliminar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    await this.plantillas.eliminar(a, id);
  }

  @Post(':id/lineas')
  @PermisoWeb('integros.plantillacontable.write')
  @ApiOperation({ summary: 'Agregar una línea por cada tipo de contribuyente' })
  @ApiResponse({ status: 409, description: '{ error } línea repetida' })
  agregarLineas(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.plantillas.agregarLineas(a, id, cuerpo);
  }

  @Put(':id/lineas/:linea')
  @PermisoWeb('integros.plantillacontable.write')
  @ApiOperation({ summary: 'Editar una línea' })
  editarLinea(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('linea', ParseIntPipe) linea: number,
    @Body() cuerpo: unknown,
  ) {
    return this.plantillas.editarLinea(a, id, linea, cuerpo);
  }

  @Delete(':id/lineas/:linea')
  @PermisoWeb('integros.plantillacontable.write')
  @ApiOperation({ summary: 'Quitar una línea' })
  quitarLinea(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('linea', ParseIntPipe) linea: number,
  ) {
    return this.plantillas.quitarLinea(a, id, linea);
  }
}
