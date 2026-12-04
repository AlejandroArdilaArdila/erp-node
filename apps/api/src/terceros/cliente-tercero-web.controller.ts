import { AccesoTerceroGuard } from './acceso-tercero.guard.js';
import {
  Body,
  Controller,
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
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type CatalogosCliente,
  type CatalogosContacto,
  ClienteTerceroService,
  ContactosTerceroService,
  CuentasTerceroService,
  type VistaCliente,
} from '@erp/domain/terceros';

/**
 * Pestaña Cliente del tercero en la aplicación web. Ver con societe.lire; cambiar (también el
 * descuento relativo) con societe.creer.
 */
@ApiTags('Web: terceros')
@Controller('web/terceros/:idTercero/cliente')
@UseGuards(SesionWebGuard, AccesoTerceroGuard)
@PermisoWeb('societe.lire')
export class ClienteTerceroWebController {
  constructor(private readonly clientes: ClienteTerceroService) {}

  @Get()
  @ApiOperation({ summary: 'Datos comerciales, resumen de ventas e historial de descuento' })
  vista(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) id: number,
  ): Promise<VistaCliente> {
    return this.clientes.vista(actor, id);
  }

  @Put()
  @PermisoWeb('societe.creer')
  @ApiOperation({ summary: 'Condiciones y forma de pago, cuenta, código contable, crédito…' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<VistaCliente> {
    return this.clientes.actualizar(actor, id, cuerpo);
  }

  @Post('descuento')
  @HttpCode(200)
  @PermisoWeb('societe.creer')
  @ApiOperation({ summary: 'Cambiar el descuento relativo (% con motivo; queda en el historial)' })
  @ApiBody({ schema: { example: { porcentaje: '5', nota: 'Cliente mayorista' } } })
  cambiarDescuento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<VistaCliente> {
    return this.clientes.cambiarDescuento(actor, id, cuerpo);
  }
}

/** Opciones de las pestañas Contactos y Cliente (fuera de /web/terceros/:id para no chocar). */
@ApiTags('Web: terceros')
@Controller('web/terceros-catalogos')
@UseGuards(SesionWebGuard)
@PermisoWeb('societe.lire')
export class CatalogosTercerosWebController {
  constructor(
    private readonly clientes: ClienteTerceroService,
    private readonly contactosTercero: ContactosTerceroService,
    private readonly cuentas: CuentasTerceroService,
  ) {}

  @Get('cliente')
  @ApiOperation({ summary: 'Condiciones y formas de pago, cuentas, prospección' })
  cliente(): Promise<CatalogosCliente> {
    return this.clientes.catalogos();
  }

  @Get('contactos')
  @ApiOperation({ summary: 'Tratamientos y roles de contacto' })
  contactos(): Promise<CatalogosContacto> {
    return this.contactosTercero.catalogos();
  }

  @Get('bancos-ach')
  @ApiOperation({ summary: 'Bancos para los lotes ACH (cuentas de terceros)' })
  async bancosAch(): Promise<{ bancos: Array<{ id: number; codigo: string; texto: string }> }> {
    return { bancos: await this.cuentas.bancosAch() };
  }
}
