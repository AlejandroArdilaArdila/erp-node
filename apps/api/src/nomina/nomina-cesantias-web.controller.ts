import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { CesantiasService } from '@erp/domain/nomina';

/** Permisos de modNomina: el menú "Liquidar Cesantías" pide empleados->read. */
const VER = 'nomina.empleados.read';
const REGISTRAR = 'nomina.empleados.write';
const ELIMINAR = 'nomina.empleados.delete';

const GRILLA = {
  year: 2025,
  desde: 0,
  cantidad: 50,
  orden: { campo: 'fullname', descendente: false },
  filtros: [{ campo: 'fullname', operador: 'contiene', valores: ['ana'] }],
};

/**
 * Cesantías e intereses de cesantías en la aplicación web (reemplaza CesantiasApi de
 * custom/nomina/class/api_cesantias.class.php). El cálculo lo hace el servidor con la librería de
 * prestaciones (docs/nomina-reglas-prestaciones.md §5 y §6).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/cesantias')
@UseGuards(SesionWebGuard)
export class NominaCesantiasWebController {
  constructor(private readonly cesantias: CesantiasService) {}

  @Post('por-liquidar')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Empleados con cesantías del año por registrar, ya calculadas (listCesantiasUsuarios)',
  })
  @ApiBody({ schema: { example: GRILLA } })
  porLiquidar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cesantias.porLiquidar(actor, cuerpo);
  }

  @Post('calcular')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Recalcular una fila con la base corregida a mano' })
  @ApiBody({ schema: { example: { year: 2025, idUser: 12, base: '1800000' } } })
  calcular(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cesantias.calcular(actor, cuerpo);
  }

  @Post()
  @HttpCode(200)
  @PermisoWeb(REGISTRAR)
  @ApiOperation({ summary: 'Registrar las cesantías del año de un lote de empleados (guardar)' })
  @ApiBody({
    schema: { example: { year: 2025, aData: [{ idUser: 12 }, { idUser: 15, base: '2100000' }] } },
  })
  @ApiResponse({ status: 409, description: '{ error } ya registradas o el año no ha terminado' })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cesantias.guardar(actor, cuerpo);
  }

  @Post('historial')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Cesantías registradas del año (Historial)' })
  @ApiBody({ schema: { example: GRILLA } })
  historial(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cesantias.historial(actor, cuerpo);
  }

  @Post('pendientes-egreso')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Cesantías registradas sin egreso validado (cesantiasPendientesEgreso)',
  })
  @ApiBody({ schema: { example: { desde: 0, cantidad: 50 } } })
  pendientesEgreso(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cesantias.pendientesEgreso(actor, cuerpo);
  }

  @Get('intereses/:anio')
  @PermisoWeb('nomina.liquidador.read')
  @ApiOperation({
    summary:
      'Intereses registrados del año por empleado, para la nómina de enero (interesesCesantias)',
  })
  intereses(@Param('anio', ParseIntPipe) anio: number) {
    return this.cesantias.interesesRegistrados(anio);
  }

  @Delete(':idUsuario/:anio')
  @PermisoWeb(ELIMINAR)
  @ApiOperation({ summary: 'Eliminar las cesantías del empleado en el año (eliminar)' })
  @ApiResponse({ status: 409, description: '{ error } tiene egreso contable validado' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('anio', ParseIntPipe) anio: number,
  ) {
    return this.cesantias.eliminar(actor, idUsuario, anio);
  }
}
