import {
  Body,
  Controller,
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
import { DepreciacionesService } from '@erp/domain/contabilidad';

/**
 * Depreciaciones del cierre fiscal en la aplicación web (pestaña Depreciaciones de
 * cierreFiscal.php y los endpoints depreciacion-* de api_cierrefiscal de integros). Lectura con
 * integros.contabilidad.read; contabilizar, revertir y unidades con integros.cierreFiscal.write
 * (integros no revisaba permisos en su API).
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/cierre-fiscal/depreciaciones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.contabilidad.read')
export class DepreciacionesWebController {
  constructor(private readonly depreciaciones: DepreciacionesService) {}

  @Get()
  @ApiOperation({ summary: 'Cuotas por activo que terminan hasta el 31/12 del año' })
  vistaPrevia(@UsuarioActual() a: UsuarioAutenticado, @Query('anio') anio: string | undefined) {
    return this.depreciaciones.vistaPrevia(a, anio);
  }

  @Get('anios')
  @ApiOperation({ summary: 'Cuotas contabilizadas y pendientes por año' })
  anios(@UsuarioActual() a: UsuarioAutenticado) {
    return this.depreciaciones.anios(a);
  }

  @Get('historial')
  @ApiOperation({ summary: 'Cuotas por activo que terminan en el año' })
  historial(@UsuarioActual() a: UsuarioAutenticado, @Query('anio') anio: string | undefined) {
    return this.depreciaciones.historial(a, anio);
  }

  @Get('activos/:id')
  @ApiOperation({ summary: 'Cronograma del activo en el año, con las acciones de cada cuota' })
  @ApiResponse({ status: 404, description: '{ error } activo de otra entidad o inexistente' })
  cronograma(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('anio') anio: string | undefined,
  ) {
    return this.depreciaciones.cronograma(a, id, anio);
  }

  @Post('periodos/:id/contabilizar')
  @HttpCode(200)
  @PermisoWeb('integros.cierreFiscal.write')
  @ApiOperation({ summary: 'Contabilizar la cuota (la primera pendiente del activo)' })
  @ApiResponse({ status: 409, description: '{ error } fuera de orden, periodo cerrado, cuentas…' })
  contabilizar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.depreciaciones.contabilizar(a, id);
  }

  @Post('periodos/:id/revertir')
  @HttpCode(200)
  @PermisoWeb('integros.cierreFiscal.write')
  @ApiOperation({ summary: 'Revertir la cuota (la última contabilizada del activo)' })
  @ApiResponse({ status: 409, description: '{ error } hay posteriores, periodo cerrado…' })
  revertir(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.depreciaciones.revertir(a, id);
  }

  @Put('periodos/:id/unidades')
  @PermisoWeb('integros.cierreFiscal.write')
  @ApiOperation({ summary: 'Unidades de producción de la cuota (activos por producción)' })
  @ApiResponse({ status: 409, description: '{ error } contabilizada, falta la anterior…' })
  unidades(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.depreciaciones.guardarUnidades(a, id, cuerpo);
  }
}
