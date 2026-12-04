import { AccesoTerceroGuard } from './acceso-tercero.guard.js';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type CuentaTercero,
  CuentasTerceroService,
  ProveedorTerceroService,
  type VistaProveedor,
} from '@erp/domain/terceros';

/**
 * Pestaña Proveedor del tercero. Como restrictedArea('societe&fournisseur') de Dolibarr: ver exige
 * fournisseur.lire y societe.lire; cambiar, societe.creer.
 */
@ApiTags('Web: terceros')
@Controller('web/terceros/:idTercero/proveedor')
@UseGuards(SesionWebGuard, AccesoTerceroGuard)
@PermisoWeb('fournisseur.lire')
export class ProveedorTerceroWebController {
  constructor(
    private readonly proveedores: ProveedorTerceroService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Condiciones de compra, resumen de compras e historial de descuento' })
  async vista(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) id: number,
  ): Promise<VistaProveedor> {
    if (!actor.admin && !(await this.sesiones.tienePermiso(actor, 'societe.lire'))) {
      throw new ForbiddenException({ error: 'No tiene permiso para ver terceros.' });
    }
    return this.proveedores.vista(actor, id);
  }

  @Put()
  @PermisoWeb('societe.creer')
  @ApiOperation({ summary: 'Condiciones y forma de pago, cuenta, código contable, ID extranjero' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<VistaProveedor> {
    return this.proveedores.actualizar(actor, id, cuerpo);
  }

  @Post('descuento')
  @HttpCode(200)
  @PermisoWeb('societe.creer')
  @ApiOperation({ summary: 'Cambiar el descuento de proveedor (% con motivo; queda en historial)' })
  @ApiBody({ schema: { example: { porcentaje: '3', nota: 'Acuerdo anual' } } })
  cambiarDescuento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<VistaProveedor> {
    return this.proveedores.cambiarDescuento(actor, id, cuerpo);
  }
}

/**
 * Pestaña Métodos de pago del tercero: cuentas bancarias (las usan los lotes ACH de pago a
 * proveedores). Ver con societe.lire; cambiar con societe.thirdparty_paymentinformation.write.
 */
@ApiTags('Web: terceros')
@Controller('web/terceros/:idTercero/cuentas')
@UseGuards(SesionWebGuard, AccesoTerceroGuard)
@PermisoWeb('societe.lire')
export class CuentasTerceroWebController {
  constructor(private readonly cuentas: CuentasTerceroService) {}

  @Get()
  @ApiOperation({ summary: 'Cuentas bancarias del tercero (la principal primero)' })
  async listar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
  ): Promise<{ cuentas: CuentaTercero[] }> {
    return { cuentas: await this.cuentas.listar(actor, idTercero) };
  }

  @Post()
  @PermisoWeb('societe.thirdparty_paymentinformation.write')
  @ApiOperation({ summary: 'Agregar cuenta (la primera queda principal)' })
  @ApiBody({
    schema: {
      example: {
        etiqueta: 'Cuenta pagos',
        numero: '123-456789-01',
        idBancoAch: 7,
        tipoCuenta: 'S',
      },
    },
  })
  async crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Body() cuerpo: unknown,
  ): Promise<{ cuentas: CuentaTercero[] }> {
    return { cuentas: await this.cuentas.crear(actor, idTercero, cuerpo) };
  }

  @Put(':id')
  @PermisoWeb('societe.thirdparty_paymentinformation.write')
  @ApiOperation({ summary: 'Editar cuenta' })
  async actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<{ cuentas: CuentaTercero[] }> {
    return { cuentas: await this.cuentas.actualizar(actor, idTercero, id, cuerpo) };
  }

  @Put(':id/principal')
  @PermisoWeb('societe.thirdparty_paymentinformation.write')
  @ApiOperation({ summary: 'Marcar como cuenta principal (la que usan los lotes ACH)' })
  async marcarPrincipal(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ cuentas: CuentaTercero[] }> {
    return { cuentas: await this.cuentas.marcarPrincipal(actor, idTercero, id) };
  }

  @Delete(':id')
  @PermisoWeb('societe.thirdparty_paymentinformation.write')
  @ApiOperation({ summary: 'Eliminar cuenta (si era la principal, pasa a la siguiente)' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ cuentas: CuentaTercero[] }> {
    return { cuentas: await this.cuentas.eliminar(actor, idTercero, id) };
  }
}
