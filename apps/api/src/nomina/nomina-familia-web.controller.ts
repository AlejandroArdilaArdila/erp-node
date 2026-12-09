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
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { FamiliaService } from '@erp/domain/nomina';

/** Datos personales: quien puede editar el Perfil de Nómina (FamiliaApi::_permiso), o admin. */
const PERFIL = 'nomina.liquidador.write';

/**
 * Familia del empleado en la aplicación web (reemplaza custom/nomina/class/api_familia.class.php):
 * pestaña Familia del Perfil de Nómina y listado Nómina › Contactos de emergencia. Requiere la
 * tabla llx_nomina_empleado_familia (la crea Dolibarr al actualizar el módulo); sin ella, 503.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/familia')
@UseGuards(SesionWebGuard)
@PermisoWeb(PERFIL)
export class NominaFamiliaWebController {
  constructor(private readonly familia: FamiliaService) {}

  @Get('empleado/:idUsuario')
  @ApiOperation({ summary: 'Personas del empleado por tipo y catálogos del formulario' })
  @ApiResponse({ status: 404, description: '{ error } empleado de otra entidad o inexistente' })
  @ApiResponse({ status: 503, description: '{ error } falta actualizar el módulo en Dolibarr' })
  empleado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.familia.empleado(actor, idUsuario);
  }

  @Post('guardar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crear o actualizar una persona (rowid para editar)' })
  @ApiBody({
    schema: {
      example: {
        fk_user: 3,
        tipo: 'EMERGENCIA',
        nombre: 'María Pérez',
        parentesco: 'Madre',
        telefono: '300 123 4567',
        principal: 1,
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.familia.guardar(actor, cuerpo);
  }

  @Post('eliminar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Eliminar una persona (si era el contacto principal, pasa al siguiente)',
  })
  @ApiBody({ schema: { example: { rowid: 12 } } })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.familia.eliminar(actor, cuerpo);
  }

  @Get('listado')
  @ApiOperation({ summary: 'Listado Contactos de emergencia y cuántos empleados no tienen' })
  @ApiQuery({
    name: 'tipo',
    required: false,
    description: 'EMERGENCIA (defecto), CARGO, REFERENCIA, TODOS o SIN_EMERGENCIA',
  })
  @ApiQuery({ name: 'retirados', required: false, description: '1 para incluir inactivos' })
  listado(@UsuarioActual() actor: UsuarioAutenticado, @Query() query: Record<string, unknown>) {
    return this.familia.listado(actor, query);
  }

  @Post('listado/excel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Excel con las filas y columnas visibles de la grilla' })
  @ApiBody({
    schema: {
      example: {
        tipo: 'EMERGENCIA',
        retirados: 0,
        ids: [12, 13],
        columnas: [{ dataField: 'empleado', label: 'Empleado', width: 180 }],
      },
    },
  })
  async excel(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<StreamableFile> {
    const a = await this.familia.excel(actor, cuerpo);
    return new StreamableFile(a.contenido, {
      type: a.tipo,
      disposition: `attachment; filename="${a.nombre}"`,
      length: a.contenido.length,
    });
  }
}
