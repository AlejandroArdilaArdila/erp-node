import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { LiquidacionContratoService } from '@erp/domain/nomina';

/** Permisos de modNomina del liquidador. */
const VER = 'nomina.liquidador.read';
const ESCRIBIR = 'nomina.liquidador.write';

/**
 * Liquidación del contrato al retiro del empleado en la aplicación web (reemplaza api_nomina:
 * GET liquidation/{id}, POST setPdfLiquidation/{id} sin el PDF y GET liquidation/rollback/{id}
 * sin la anulación contable). Montos como texto decimal.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/liquidacion-contrato')
@UseGuards(SesionWebGuard)
export class NominaLiquidacionContratoWebController {
  constructor(private readonly liquidacion: LiquidacionContratoService) {}

  @Get(':idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Liquidación del contrato con los parámetros dados o lo aprobado con el último PDF (liquidation)',
  })
  @ApiQuery({ name: 'finContrato', required: false, example: '2026-12-15' })
  @ApiQuery({ name: 'inicioSociales', required: false, example: '2026-01-01' })
  @ApiQuery({ name: 'promedioVariable', required: false, example: '150000' })
  @ApiQuery({ name: 'pendientes', required: false, example: '0' })
  @ApiQuery({ name: 'bono', required: false, example: '0' })
  @ApiQuery({ name: 'desdeCesantias', required: false })
  @ApiQuery({ name: 'desdePrima', required: false })
  @ApiQuery({ name: 'desdeVacaciones', required: false })
  @ApiQuery({ name: 'sinJustaCausa', required: false, description: 'Despido sin justa causa' })
  @ApiQuery({
    name: 'finPactado',
    required: false,
    description: 'Fin pactado (término fijo / obra)',
  })
  @ApiResponse({ status: 404, description: '{ error } empleado no encontrado' })
  ver(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Query() query: Record<string, unknown>,
  ) {
    return this.liquidacion.liquidacion(actor, idUsuario, query);
  }

  @Post(':idUsuario/aprobar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary: 'Aprobar la liquidación y guardar sus valores (setPdfLiquidation, sin el PDF)',
  })
  @ApiBody({
    schema: {
      example: {
        razon: 'Renuncia voluntaria',
        finContrato: '2026-12-15T17:00',
        inicioSociales: '2026-01-01',
        promedioVariable: '0',
        pendientes: '0',
        bono: '0',
        sinJustaCausa: false,
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } la liquidación ya tiene egreso' })
  aprobar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.liquidacion.aprobar(actor, idUsuario, cuerpo);
  }

  @Post(':idUsuario/reiniciar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Reiniciar la liquidación (liquidation/rollback)' })
  @ApiResponse({
    status: 409,
    description:
      '{ error } periodo contable cerrado, o ya tiene egreso (anular desde el ERP clásico)',
  })
  reiniciar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.liquidacion.reiniciar(actor, idUsuario);
  }
}
