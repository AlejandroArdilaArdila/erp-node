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
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { ConceptosService } from '@erp/domain/nomina';

/** Permisos del liquidador de nómina (modNomina: liquidador read/write). */
const VER = 'nomina.liquidador.read';
const EDITAR = 'nomina.liquidador.write';

const TIPO = {
  name: 'tipo',
  enum: ['retenciones', 'no-constitutivos', 'rentas-exentas'],
  description:
    'retenciones (withholdings), no-constitutivos (non-constitutives-incomes), rentas-exentas (exempt-incomes)',
};

/**
 * Conceptos recurrentes del liquidador de nómina en la aplicación web: catálogos de retención,
 * bonos, deducciones y libranzas (reemplaza esas rutas de custom/nomina/class/api_nomina.class.php).
 * Las rutas GET del PHP que cambiaban datos (bonus/payroll/delete, deduction/payroll/delete) son
 * DELETE. Las respuestas son JSON (el PHP devolvía muchas como texto JSON dentro de JSON).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/conceptos')
@UseGuards(SesionWebGuard)
export class NominaConceptosWebController {
  constructor(private readonly conceptos: ConceptosService) {}

  // ── Catálogos de retención ─────────────────────────────────────────────────

  @Get('catalogos/:tipo')
  @PermisoWeb(VER)
  @ApiParam(TIPO)
  @ApiOperation({ summary: 'Catálogo del sistema (withholdings, non-constitutives…, exempt…)' })
  catalogo(@Param('tipo') tipo: string) {
    return this.conceptos.catalogo(tipo);
  }

  @Get('catalogos/:tipo/semestrales')
  @PermisoWeb(VER)
  @ApiParam(TIPO)
  @ApiOperation({ summary: 'Catálogo semestral (…/semester)' })
  semestral(@Param('tipo') tipo: string) {
    return this.conceptos.catalogoSemestral(tipo);
  }

  @Get('catalogos/:tipo/adicionales')
  @PermisoWeb(VER)
  @ApiParam(TIPO)
  @ApiOperation({ summary: 'Conceptos que agregó el usuario (…/additional)' })
  adicionales(@Param('tipo') tipo: string) {
    return this.conceptos.adicionales(tipo);
  }

  @Post('catalogos/:tipo/adicionales')
  @PermisoWeb(EDITAR)
  @ApiParam(TIPO)
  @ApiBody({ schema: { example: { label: 'Aporte voluntario AFC' } } })
  @ApiOperation({ summary: 'Agregar un concepto; devuelve los adicionales (POST …/additional)' })
  agregarAdicional(@Param('tipo') tipo: string, @Body() cuerpo: unknown) {
    return this.conceptos.agregarAdicional(tipo, cuerpo);
  }

  // ── Lo vigente en el período de la nómina ──────────────────────────────────

  @Post('recurrentes-periodo')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiBody({
    schema: {
      example: { fk_users: [3, 4], inicioPeriodo: '01/12/2026', finPeriodo: '31/12/2026' },
    },
  })
  @ApiOperation({
    summary: 'Bonos y deducciones vigentes de varios empleados (recurrentes-periodo)',
  })
  recurrentesPeriodo(@Body() cuerpo: unknown) {
    return this.conceptos.recurrentesPeriodo(cuerpo);
  }

  // ── Bonos ──────────────────────────────────────────────────────────────────

  @Get('bonos/usuario/:idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Bonos asignados al empleado (getBonuses)' })
  bonosUsuario(@Param('idUsuario', ParseIntPipe) idUsuario: number) {
    return this.conceptos.bonosUsuario(idUsuario);
  }

  @Post('bonos')
  @PermisoWeb(EDITAR)
  @ApiBody({
    schema: {
      example: {
        label: 'Bono de alimentación',
        default: '150000',
        fkuser: 3,
        active: 1,
        cuenta: '',
        fecha_inicio: '2026-12-01',
        fecha_fin: null,
        inicioPeriodo: '01/12/2026',
        finPeriodo: '31/12/2026',
      },
    },
  })
  @ApiOperation({ summary: 'Crear un bono, recurrente o de una sola vez (bonus/additional)' })
  crearBono(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.conceptos.crearBono(actor, cuerpo);
  }

  @Put('bonos/usuario/:idUsuario')
  @PermisoWeb(EDITAR)
  @ApiBody({
    schema: {
      example: { aData: { '5': { label: 'Rodamiento', value: '$ 120.000' } }, eliminados: [7] },
    },
  })
  @ApiOperation({ summary: 'Guardar los bonos del empleado (saveBonus)' })
  guardarBonos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.conceptos.guardarBonos(actor, idUsuario, cuerpo);
  }

  @Put('bonos/:id/usuario/:idUsuario')
  @PermisoWeb(EDITAR)
  @ApiBody({ schema: { example: { value: '150000' } } })
  @ApiOperation({ summary: 'Valor del bono para el empleado (bonus/update)' })
  valorBono(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.conceptos.valorBono(actor, id, idUsuario, cuerpo);
  }

  @Put('bonos/:id/desactivar')
  @PermisoWeb(EDITAR)
  @ApiResponse({ status: 404, description: '{ error } el bono no existe' })
  @ApiOperation({ summary: 'Desactivar un bono (bonus/disable)' })
  desactivarBono(@Param('id', ParseIntPipe) id: number) {
    return this.conceptos.desactivarBono(id);
  }

  @Put('bonos/:id/cuenta')
  @PermisoWeb(EDITAR)
  @ApiBody({ schema: { example: { cuenta: '510527' } } })
  @ApiOperation({ summary: 'Cuenta contable propia del bono; vacía = la del rol (bonus/account)' })
  cuentaBono(@Param('id', ParseIntPipe) id: number, @Body() cuerpo: unknown) {
    return this.conceptos.cuentaBono(id, cuerpo);
  }

  @Delete('bonos/:id')
  @PermisoWeb(EDITAR)
  @ApiOperation({
    summary: 'Desactivar el bono y quitarlo a todos los empleados (GET bonus/payroll/delete)',
  })
  eliminarBono(@Param('id', ParseIntPipe) id: number) {
    return this.conceptos.eliminarBono(id);
  }

  // ── Deducciones ────────────────────────────────────────────────────────────

  @Get('deducciones/usuario/:idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Deducciones vigentes del empleado en el período (?inicioPeriodo&finPeriodo dd/mm/aaaa) (ret/additional)',
  })
  deducciones(
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Query('inicioPeriodo') inicioPeriodo?: string,
    @Query('finPeriodo') finPeriodo?: string,
  ) {
    return this.conceptos.deducciones(idUsuario, { inicioPeriodo, finPeriodo });
  }

  @Get('deducciones/catalogo/:idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Catálogo de deducciones con el valor del empleado (getDeductions)' })
  catalogoDeducciones(@Param('idUsuario', ParseIntPipe) idUsuario: number) {
    return this.conceptos.catalogoDeducciones(idUsuario);
  }

  @Post('deducciones')
  @PermisoWeb(EDITAR)
  @ApiBody({
    schema: {
      example: {
        label: 'Préstamo empresa',
        default: '50000',
        global: false,
        fkuser: 3,
        active: 1,
        cuenta: '',
        fecha_inicio: null,
        fecha_fin: null,
        inicioPeriodo: '01/12/2026',
        finPeriodo: '31/12/2026',
      },
    },
  })
  @ApiOperation({ summary: 'Crear una deducción (POST ret/additional)' })
  crearDeduccion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.conceptos.crearDeduccion(actor, cuerpo);
  }

  @Put('deducciones/usuario/:idUsuario')
  @PermisoWeb(EDITAR)
  @ApiBody({ schema: { example: { aData: { '4': '30000', '9': { value: '12000' } } } } })
  @ApiOperation({ summary: 'Valor de cada deducción para el empleado (saveDeductions)' })
  guardarDeducciones(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.conceptos.guardarDeducciones(actor, idUsuario, cuerpo);
  }

  @Put('deducciones/:id/desactivar')
  @PermisoWeb(EDITAR)
  @ApiOperation({
    summary: 'Desactivar una deducción (deduction/disable); { status: false } si es de otro módulo',
  })
  desactivarDeduccion(@Param('id', ParseIntPipe) id: number) {
    return this.conceptos.desactivarDeduccion(id);
  }

  @Put('deducciones/:id/cuenta')
  @PermisoWeb(EDITAR)
  @ApiBody({ schema: { example: { cuenta: '237030' } } })
  @ApiOperation({ summary: 'Cuenta contable propia de la deducción (deduction/account)' })
  cuentaDeduccion(@Param('id', ParseIntPipe) id: number, @Body() cuerpo: unknown) {
    return this.conceptos.cuentaDeduccion(id, cuerpo);
  }

  @Delete('deducciones/:id/usuario/:idUsuario')
  @PermisoWeb(EDITAR)
  @ApiOperation({
    summary: 'Desactivar la deducción y quitársela al empleado (GET deduction/payroll/delete)',
  })
  eliminarDeduccion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.conceptos.eliminarDeduccion(actor, id, idUsuario);
  }

  // ── Libranzas ──────────────────────────────────────────────────────────────

  @Get('libranzas/:idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Libranzas con cuotas pendientes y su suma (getLibranzas)' })
  libranzas(@Param('idUsuario', ParseIntPipe) idUsuario: number) {
    return this.conceptos.libranzas(idUsuario);
  }
}
