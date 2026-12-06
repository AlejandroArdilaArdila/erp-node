import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PermisoWeb, SesionWebGuard } from '@erp/domain/auth';
import {
  type CuentaLibro,
  type RegistroContable,
  RegistrosContablesService,
  type TotalesLibro,
} from '@erp/domain/contabilidad';

/**
 * Registros contables (libro de movimientos) en la aplicación web, en consulta: reemplaza
 * contabilidad_list.php?action=registrosContables. Permiso integros.contabilidad.read.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/registros')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.contabilidad.read')
export class RegistrosContablesWebController {
  constructor(private readonly registros: RegistrosContablesService) {}

  @Get('anios')
  @ApiOperation({ summary: 'Años con movimientos (y el actual)' })
  anios(): Promise<number[]> {
    return this.registros.anios();
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Movimientos del año (paginados y filtrados), con totales de lo filtrado',
  })
  @ApiQuery({ name: 'anio', required: false })
  @ApiQuery({ name: 'cuenta', required: false, description: 'Solo esa cuenta' })
  @ApiResponse({ status: 400, description: '{ error } consulta, año o cuenta inválidos' })
  consulta(
    @Query('anio') anio: string | undefined,
    @Query('cuenta') cuenta: string | undefined,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: RegistroContable[]; total: number; totales: TotalesLibro }> {
    return this.registros.movimientos(anio, cuenta, cuerpo);
  }

  @Post('por-cuenta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Débitos, créditos y saldo del año por cuenta' })
  @ApiQuery({ name: 'anio', required: false })
  @ApiResponse({ status: 400, description: '{ error } consulta o año inválidos' })
  porCuenta(
    @Query('anio') anio: string | undefined,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: CuentaLibro[]; total: number; totales: TotalesLibro }> {
    return this.registros.porCuenta(anio, cuerpo);
  }
}
