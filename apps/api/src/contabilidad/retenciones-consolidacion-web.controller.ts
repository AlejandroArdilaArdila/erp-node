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
import { RetencionesConsolidacionService } from '@erp/domain/contabilidad';

const GESTIONAR = 'integros.retencionesrecibidas.gestionar';

/**
 * Consolidación de las retenciones que me practicaron (fase 2 de api_retencionesrecibidas de
 * integros): descontarlas en la declaración de un periodo. Ver con
 * integros.retencionesrecibidas.leer; configurar, consolidar y anular con
 * integros.retencionesrecibidas.gestionar.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/retenciones/consolidacion')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.retencionesrecibidas.leer')
export class RetencionesConsolidacionWebController {
  constructor(private readonly consolidacion: RetencionesConsolidacionService) {}

  @Get('config')
  @ApiOperation({ summary: 'Cuentas y terceros del impuesto por pagar y opciones' })
  config(@UsuarioActual() a: UsuarioAutenticado) {
    return this.consolidacion.config(a);
  }

  @Put('config')
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Guardar la configuración de la consolidación' })
  @ApiResponse({ status: 400, description: '{ error } dato inválido o cuenta no auxiliar' })
  guardarConfig(@UsuarioActual() a: UsuarioAutenticado, @Body() body: unknown) {
    return this.consolidacion.guardarConfig(a, body);
  }

  @Get('cuentas')
  @ApiOperation({ summary: 'Cuentas auxiliares activas por código o nombre (2+ caracteres)' })
  cuentas(@Query('q') q: string | undefined) {
    return this.consolidacion.buscarCuentas(q);
  }

  @Get('periodos')
  @ApiOperation({ summary: 'Periodos de declaración del año (?tipo, anio)' })
  periodos(@Query() q: Record<string, string>) {
    return this.consolidacion.periodosDeclaracion(q);
  }

  @Get('disponibles')
  @ApiOperation({ summary: 'Retenciones que se pueden descontar (?tipo, periodo, idCiudad)' })
  disponibles(@UsuarioActual() a: UsuarioAutenticado, @Query() q: Record<string, string>) {
    return this.consolidacion.disponibles(a, q);
  }

  @Post()
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Consolidar: nota contable validada y registro de lo usado' })
  @ApiResponse({
    status: 409,
    description: '{ error } falta configuración, cambió lo disponible o hay avisos',
  })
  consolidar(@UsuarioActual() a: UsuarioAutenticado, @Body() body: unknown) {
    return this.consolidacion.consolidar(a, body);
  }

  @Get('historial')
  @ApiOperation({ summary: 'Consolidaciones del año (?anio, tipo)' })
  historial(@UsuarioActual() a: UsuarioAutenticado, @Query() q: Record<string, string>) {
    return this.consolidacion.consolidaciones(a, q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Retenciones usadas en una consolidación' })
  detalle(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.consolidacion.detalle(a, id);
  }

  @Post(':id/anular')
  @HttpCode(204)
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Anular: anula la nota y libera las retenciones' })
  async anular(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    await this.consolidacion.anular(a, id);
  }
}
