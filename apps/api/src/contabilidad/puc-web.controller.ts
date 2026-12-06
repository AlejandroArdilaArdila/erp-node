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
import { PucService } from '@erp/domain/contabilidad';

/**
 * Plan de cuentas (PUC) en la aplicación web: reemplaza puc_conf.php. Permiso
 * integros.configuracion.write (el del menú de integros); eliminar: integros.puc.delete.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/puc')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.configuracion.write')
export class PucWebController {
  constructor(private readonly puc: PucService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cuentas (paginadas, filtradas y ordenadas)' })
  @ApiResponse({ status: 400, description: '{ error } consulta inválida' })
  consulta(@Body() cuerpo: unknown) {
    return this.puc.consultar(cuerpo);
  }

  @Get('catalogos')
  @ApiOperation({ summary: 'Tipos de cuenta, grupos y clasificaciones' })
  catalogos() {
    return this.puc.catalogos();
  }

  @Get('padre')
  @ApiOperation({ summary: 'Cuenta padre que tendría un código' })
  padre(@Query('codigo') codigo: string | undefined) {
    return this.puc.padre(codigo);
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Terceros por nombre o NIT (2+ caracteres)' })
  terceros(@Query('q') q: string | undefined) {
    return this.puc.buscarTerceros(q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de la cuenta con sus usos' })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  ficha(@Param('id', ParseIntPipe) id: number) {
    return this.puc.ficha(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crear una cuenta' })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos o falta el padre' })
  @ApiResponse({ status: 409, description: '{ error } código repetido' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.puc.crear(a, cuerpo);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Editar una cuenta' })
  @ApiResponse({ status: 409, description: '{ error } código repetido o en uso' })
  editar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.puc.editar(a, id, cuerpo);
  }

  @Put(':id/estado')
  @ApiOperation({ summary: 'Activar o inactivar ({ activa: boolean })' })
  estado(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: { activa?: unknown } | undefined,
  ) {
    return this.puc.cambiarEstado(a, id, cuerpo?.activa);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('integros.puc.delete')
  @ApiOperation({ summary: 'Eliminar una cuenta sin usos' })
  @ApiResponse({ status: 409, description: '{ error, usos } en uso: se puede inactivar' })
  async eliminar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    await this.puc.eliminar(a, id);
  }
}
