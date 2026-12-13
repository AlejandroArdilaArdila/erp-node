import { Body, Controller, HttpCode, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { ORIGENES_PAGO, PagosNominaService } from '@erp/domain/nomina';

/**
 * Pagar y anular son escritura del liquidador de nómina (modNomina liquidador->write), el mismo
 * permiso de las demás acciones con dinero de nómina (primas, provisiones, liquidación).
 */
const ESCRIBIR = 'nomina.liquidador.write';

const ORIGEN = {
  name: 'origen',
  enum: [...ORIGENES_PAGO],
  description:
    'anticipo-vacaciones (id de la vacación), cesantias-fondo (id de la cesantía) o prima (id de llx_prima, la prima creada en Crear Primas)',
};

/**
 * Orquestador único de pagos de nómina en la aplicación web (docs/nomina-pagos.md). Reemplaza
 * registrarEgresoVacaciones / anularAnticipoVacaciones (api_vacaciones) y registrarEgresoCesantias
 * (api_cesantias) y registrarEgresoPrima (api_primas) de custom/nomina. El monto lo calcula el servidor: los medios deben sumar el neto.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/pagos')
@UseGuards(SesionWebGuard)
export class NominaPagosWebController {
  constructor(private readonly pagos: PagosNominaService) {}

  @Post(':origen/:id')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Pagar: nota de causación (si aplica) + egreso del neto calculado en el servidor + vínculo, en una transacción',
  })
  @ApiParam(ORIGEN)
  @ApiBody({
    schema: {
      example: {
        fecha: '2026-12-09',
        medios: [{ idCuenta: 3, valor: '1250000' }],
        retencion: '0',
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } los medios no suman el neto' })
  @ApiResponse({ status: 409, description: '{ error } ya pagado, banco sin cuenta contable…' })
  pagar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('origen') origen: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.pagos.pagar(actor, origen, id, cuerpo);
  }

  @Post(':origen/:id/anular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Anular el pago vigente por la reversa del motor (sin conciliar y con periodo abierto)',
  })
  @ApiParam(ORIGEN)
  @ApiResponse({ status: 409, description: '{ error } conciliado, periodo cerrado, sin pago' })
  anular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('origen') origen: string,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pagos.anular(actor, origen, id);
  }
}
