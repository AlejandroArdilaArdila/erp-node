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
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  CuentasUsuarioService,
  PerfilNominaService,
  type TienePermisoNomina,
} from '@erp/domain/nomina';

/** Permiso de la pestaña "Perfil de Nómina" en Dolibarr (modNomina: tabs de 'user'). */
const PERFIL = 'nomina.liquidador.write';

/**
 * Perfil de nómina y cuentas bancarias del usuario en la aplicación web (reemplaza
 * custom/nomina/admin/perfil_nomina.php, admin/user_bank.php y PerfilApi de api_perfil.class.php).
 * API nueva, no el contrato de Dolibarr: mismos nombres de campos, ids de cuentas y libranzas como
 * número, dinero como texto decimal. El perfil exige nomina.liquidador.write (la condición de la
 * pestaña; la API de Dolibarr no revisaba permisos). Las cuentas, los de user/bank.php (servicio).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/perfil')
@UseGuards(SesionWebGuard)
export class NominaPerfilWebController {
  constructor(
    private readonly perfil: PerfilNominaService,
    private readonly cuentas: CuentasUsuarioService,
    private readonly sesiones: SesionWebService,
  ) {}

  /** Permisos de quien consulta (reglas de la pestaña de cuentas). */
  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoNomina> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get(':idUsuario')
  @PermisoWeb(PERFIL)
  @ApiOperation({
    summary:
      'Perfil de nómina del usuario con sus listas (configuracion-nomina); deja el log "consultó Perfil de Nómina"',
  })
  @ApiResponse({ status: 404, description: '{ error: "Usuario no encontrado" }' })
  ver(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.perfil.perfil(actor, idUsuario);
  }

  @Put(':idUsuario/campos/:campo')
  @PermisoWeb(PERFIL)
  @ApiOperation({
    summary:
      'Guardar un campo del perfil (actualizar): salary, fechaingreso, eps, arl… o selectfk_bank (cuenta predeterminada)',
  })
  @ApiBody({ schema: { example: { valor: '3000000' } } })
  @ApiResponse({ status: 200, description: '{ msg: "Campo salary actualizado correctamente" }' })
  @ApiResponse({ status: 400, description: '{ error } campo o valor inválido' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('campo') campo: string,
    @Body() cuerpo: unknown,
  ) {
    return this.perfil.actualizarCampo(actor, idUsuario, campo, cuerpo);
  }

  @Post(':idUsuario/libranzas')
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Agregar una libranza (agregar-libranza)' })
  @ApiBody({
    schema: {
      example: { descripcion: 'Crédito', valor: '150000', cuotas: 10, pagadas: 0, fk_tercero: 5 },
    },
  })
  @ApiResponse({ status: 201, description: '{ msg, libranzas_list }' })
  agregarLibranza(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.perfil.agregarLibranza(actor, idUsuario, cuerpo);
  }

  @Delete(':idUsuario/libranzas/:idLibranza')
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Anular una libranza (eliminar-libranza: status 0)' })
  @ApiResponse({ status: 404, description: '{ error: "La libranza no existe." }' })
  eliminarLibranza(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('idLibranza', ParseIntPipe) idLibranza: number,
  ) {
    return this.perfil.eliminarLibranza(actor, idUsuario, idLibranza);
  }

  @Put(':idUsuario/deducciones/:concepto')
  @PermisoWeb(PERFIL)
  @ApiOperation({
    summary:
      'Valor de una deducción (guardar-deduccion sin soporte): dependents | housingInterest | prepaidHealth',
  })
  @ApiBody({ schema: { example: { valor: '250000' } } })
  guardarDeduccion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('concepto') concepto: string,
    @Body() cuerpo: unknown,
  ) {
    return this.perfil.guardarDeduccion(actor, idUsuario, concepto, cuerpo);
  }

  @Post(':idUsuario/liquidaciones/consulta')
  @HttpCode(200)
  @PermisoWeb(PERFIL)
  @ApiOperation({
    summary: 'Liquidaciones de nómina del usuario (grilla: paginado, filtros, orden)',
  })
  @ApiBody({
    schema: {
      example: { desde: 0, cantidad: 50, orden: { campo: 'periodo_fin', descendente: true } },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: LiquidacionPerfil[], total }' })
  liquidaciones(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.perfil.liquidaciones(actor, idUsuario, cuerpo);
  }

  // ── Cuentas bancarias (RRHH y Banco) ────────────────────────────────────────────────────

  @Get(':idUsuario/bancos')
  @ApiOperation({
    summary:
      'Cuentas bancarias del empleado y bancos ACH (bancos-usuario); `editable` según permisos',
  })
  @ApiResponse({ status: 403, description: 'Ni user.user.lire, ni administrador, ni el propio' })
  async bancos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.cuentas.listar(actor, idUsuario, await this.tiene(actor));
  }

  @Post(':idUsuario/bancos')
  @ApiOperation({ summary: 'Crear una cuenta (guardar-banco-usuario): queda como predeterminada' })
  @ApiBody({
    schema: {
      example: {
        label: 'Nómina',
        bank: 'Bancolombia',
        number: '123',
        iban: '',
        bic: '',
        fk_banco_pago: 7,
        tipo_cuenta: 'S',
      },
    },
  })
  async crearCuenta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuentas.guardar(actor, idUsuario, null, cuerpo, await this.tiene(actor));
  }

  @Put(':idUsuario/bancos/:idCuenta')
  @ApiOperation({ summary: 'Editar una cuenta del empleado (guardar-banco-usuario)' })
  @ApiResponse({ status: 404, description: '{ error: "La cuenta bancaria no existe." }' })
  async editarCuenta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('idCuenta', ParseIntPipe) idCuenta: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuentas.guardar(actor, idUsuario, idCuenta, cuerpo, await this.tiene(actor));
  }

  @Delete(':idUsuario/bancos/:idCuenta')
  @ApiOperation({ summary: 'Eliminar una cuenta del empleado (eliminar-banco-usuario)' })
  @ApiResponse({ status: 404, description: '{ error: "La cuenta bancaria no existe." }' })
  async eliminarCuenta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('idCuenta', ParseIntPipe) idCuenta: number,
  ) {
    return this.cuentas.eliminar(actor, idUsuario, idCuenta, await this.tiene(actor));
  }
}
