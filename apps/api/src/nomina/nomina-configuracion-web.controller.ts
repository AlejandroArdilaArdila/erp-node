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
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { NominaConfiguracionService } from '@erp/domain/nomina';

/**
 * Configuración de nómina en la aplicación web: reemplaza custom/nomina/configuracion.php y su API
 * (class/api_configuracion.class.php). Permiso nomina.empleados.write, el del menú Configuración
 * (la API de Dolibarr no pedía ninguno).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/configuracion')
@UseGuards(SesionWebGuard)
@PermisoWeb('nomina.empleados.write')
export class NominaConfiguracionWebController {
  constructor(private readonly configuracion: NominaConfiguracionService) {}

  @Post('empleados/consulta')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Empleados del grupo NOMINA (paginados) con su cuenta de pago (la de RRHH y Banco), la cuenta de la empresa para pagar y las cuentas de la empresa abiertas',
  })
  @ApiResponse({ status: 400, description: '{ error } consulta inválida' })
  empleados(@Body() cuerpo: unknown) {
    return this.configuracion.empleados(cuerpo);
  }

  @Put('empleados/:id/cuenta-empresa')
  @ApiOperation({ summary: 'Cuenta de la empresa desde la que se le paga al empleado' })
  @ApiBody({ schema: { example: { idCuentaEmpresa: 3 } } })
  @ApiResponse({
    status: 400,
    description: '{ error } cuenta cerrada o inexistente, o se mandó número o tipo de cuenta',
  })
  @ApiResponse({ status: 404, description: '{ error } no es empleado de nómina' })
  cuentaEmpresa(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.configuracion.actualizarCuentaEmpresa(actor, id, cuerpo);
  }

  @Get('empleados/:id/cuentas')
  @ApiOperation({
    summary:
      'Cuenta de pago del empleado y sus cuentas de RRHH y Banco (para elegir la predeterminada)',
  })
  @ApiResponse({ status: 404, description: '{ error } no es empleado de nómina' })
  cuentasEmpleado(@Param('id', ParseIntPipe) id: number) {
    return this.configuracion.cuentasEmpleado(id);
  }

  @Put('empleados/:id/cuenta-predeterminada')
  @ApiOperation({
    summary:
      'Elegir la cuenta predeterminada (de pago) del empleado entre las de RRHH y Banco; la copia al ERP clásico',
  })
  @ApiBody({ schema: { example: { idCuenta: 11 } } })
  @ApiResponse({ status: 404, description: '{ error } no es empleado o la cuenta no es suya' })
  cuentaPredeterminada(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.configuracion.elegirCuentaPredeterminada(actor, id, cuerpo);
  }

  @Get('empleados/:id/bonos')
  @ApiOperation({ summary: 'Bonos recurrentes del empleado y catálogo de bonos activos' })
  bonos(@Param('id', ParseIntPipe) id: number) {
    return this.configuracion.bonos(id);
  }

  @Put('empleados/:id/bonos')
  @ApiOperation({ summary: 'Guardar bonos (crear, cambiar y quitar); audita nomina_empleados' })
  @ApiBody({
    schema: {
      example: {
        bonos: [{ id: 0, idConcepto: 2, valor: '150000', desde: '2026-01-01', hasta: null }],
        eliminados: [7],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  guardarBonos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.configuracion.guardarBonos(actor, id, cuerpo);
  }

  @Get('empleados/:id/deducciones')
  @ApiOperation({
    summary: 'Deducciones del empleado (globales y propias, con su bloqueo) y catálogo',
  })
  deducciones(@Param('id', ParseIntPipe) id: number) {
    return this.configuracion.deducciones(id);
  }

  @Put('empleados/:id/deducciones')
  @ApiOperation({
    summary: 'Guardar deducciones (las de Gastos y viáticos no se tocan); audita nomina_empleados',
  })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos o deducción protegida' })
  guardarDeducciones(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.configuracion.guardarDeducciones(actor, id, cuerpo);
  }

  @Post('seguridad-social/consulta')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Entidades de seguridad social con su tercero y cuentas por rol (paginadas) y roles',
  })
  seguridadSocial(@Body() cuerpo: unknown) {
    return this.configuracion.seguridadSocial(cuerpo);
  }

  @Put('seguridad-social/:id/tercero')
  @ApiOperation({
    summary: 'Tercero de la entidad; audita nomina_configuracion (seguridad_social)',
  })
  @ApiBody({ schema: { example: { idTercero: 142 } } })
  @ApiResponse({ status: 404, description: '{ error } la entidad no existe' })
  tercero(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.configuracion.asignarTercero(actor, id, cuerpo);
  }

  @Put('seguridad-social/:id/roles/:idRol')
  @ApiOperation({ summary: 'Cuentas débito / crédito de la entidad para el rol' })
  @ApiBody({ schema: { example: { cuentaDebito: '510569', cuentaCredito: null } } })
  cuentasSeguridadSocial(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idRol', ParseIntPipe) idRol: number,
    @Body() cuerpo: unknown,
  ) {
    return this.configuracion.cuentasSeguridadSocial(actor, id, idRol, cuerpo);
  }

  @Post('conceptos/consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Conceptos activos con sus cuentas por rol (paginados) y roles' })
  conceptos(@Body() cuerpo: unknown) {
    return this.configuracion.conceptos(cuerpo);
  }

  @Put('conceptos/:id/roles/:idRol')
  @ApiOperation({
    summary: 'Cuentas del concepto para el rol (también las del 100 %); audita conceptos',
  })
  @ApiBody({ schema: { example: { cuentaDebito: '510506', cuentaCredito100: '250505' } } })
  cuentasConcepto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idRol', ParseIntPipe) idRol: number,
    @Body() cuerpo: unknown,
  ) {
    return this.configuracion.cuentasConcepto(actor, id, idRol, cuerpo);
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Terceros activos por nombre (20)' })
  terceros(@Query('q') q: string | undefined) {
    return this.configuracion.buscarTerceros(q);
  }

  @Get('cuentas-puc')
  @ApiOperation({ summary: 'Cuentas activas del PUC por código o nombre (30)' })
  cuentas(@Query('q') q: string | undefined) {
    return this.configuracion.buscarCuentas(q);
  }
}
