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
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  EgresosLibresService,
  EgresosListadoService,
  type TienePermisoCompras,
} from '@erp/domain/compras';

/**
 * Comprobantes de egreso libres (tipo 3) de la aplicación web: el dinero sale de una o varias
 * cuentas bancarias hacia las cuentas contables que se elijan, a un proveedor, cliente o empleado.
 * Permiso de integros "Egresos Contables" (integros.egresos.write).
 */
@ApiTags('Web: comprobantes de egreso')
@Controller('web/egresos')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.egresos.write')
export class EgresosWebController {
  constructor(
    private readonly libres: EgresosLibresService,
    private readonly listado: EgresosListadoService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCompras> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get()
  @ApiOperation({ summary: 'Últimos comprobantes de egreso (?q= ref, tercero u observación)' })
  async recientes(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q: string = '') {
    return this.libres.recientes(actor, q, await this.tiene(actor));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Listado con grilla del servidor (filtros, orden, página) y total del valor filtrado',
  })
  consulta(@Body() cuerpo: unknown) {
    return this.listado.consultar(cuerpo);
  }

  @Get('libre/opciones')
  @ApiOperation({
    summary: 'Egreso libre: cuentas bancarias, bancos por cuenta contable y aviso de numeración',
  })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.libres.opciones(actor, await this.tiene(actor));
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Buscar tercero (?tipo=proveedor|cliente|empleado&q=)' })
  async terceros(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('tipo') tipo: string = '',
    @Query('q') q: string = '',
  ) {
    return this.libres.terceros(actor, tipo, q, await this.tiene(actor));
  }

  @Get('cuentas')
  @ApiOperation({
    summary: 'Buscar cuenta contable de movimiento (hoja y activa) por código o nombre',
  })
  async cuentas(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q: string = '') {
    return this.libres.cuentas(actor, q, await this.tiene(actor));
  }

  @Get('facturas-pendientes')
  @ApiOperation({
    summary: 'Facturas de proveedor con saldo (?proveedor=) para cruzar en una línea',
  })
  async facturasPendientes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('proveedor', ParseIntPipe) proveedor: number,
  ) {
    return this.libres.facturasPendientes(actor, proveedor, await this.tiene(actor));
  }

  @Post('libre')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Registrar un egreso libre validado (asiento, banco y facturas que cruza)',
  })
  @ApiBody({
    schema: {
      example: {
        tipoTercero: 'proveedor',
        idTercero: 139,
        fecha: '2026-12-05',
        observacion: 'Arriendo de diciembre',
        medios: [{ idCuenta: 1, valor: '1000000' }],
        lineas: [
          {
            cuenta: '51201001',
            detalle: 'Arriendo',
            descripcion: 'Arriendo de diciembre',
            debito: '1000000',
          },
        ],
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } cuenta, banco, periodo cerrado, factura…' })
  async registrar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libres.registrar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('anticipo')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Registrar un anticipo a proveedor (egreso tipo 2 validado: asiento y banco)',
  })
  @ApiBody({
    schema: {
      example: {
        idProveedor: 139,
        fecha: '2026-12-05',
        observacion: 'Anticipo pedido de diciembre',
        medios: [{ idCuenta: 5, valor: '500000' }],
      },
    },
  })
  async anticipo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libres.registrarAnticipo(actor, cuerpo, await this.tiene(actor));
  }

  @Get('anticipos')
  @ApiOperation({ summary: 'Anticipos del proveedor con saldo (?proveedor=)' })
  async anticipos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('proveedor', ParseIntPipe) proveedor: number,
  ) {
    return this.libres.anticiposConSaldo(actor, proveedor, await this.tiene(actor));
  }

  @Post(':idEgreso/anular')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Anular un egreso libre o un anticipo validado, o un borrador de cualquier tipo (no los de Nómina o Gastos y viáticos, ni un anticipo aplicado)',
  })
  async anular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idEgreso', ParseIntPipe) idEgreso: number,
  ) {
    return this.libres.anular(actor, idEgreso, await this.tiene(actor));
  }

  /** Al final: las rutas fijas (terceros, cuentas, anticipos…) se declaran antes. */
  @Get(':idEgreso')
  @ApiOperation({
    summary: 'Ficha del egreso: medios de pago, facturas, líneas, asiento y bloqueo por origen',
  })
  ficha(@Param('idEgreso', ParseIntPipe) idEgreso: number) {
    return this.listado.ficha(idEgreso);
  }
}
