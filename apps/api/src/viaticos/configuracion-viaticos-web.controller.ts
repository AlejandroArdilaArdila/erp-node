import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  GruposPermisosService,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { ConfiguracionViaticoService } from '@erp/domain/viaticos';

/**
 * Gastos y viáticos · Configuración (reemplaza custom/gastosviaticos/admin/setup.php y
 * admin/permisos.php). Solo administradores (lo revisa el servicio). Ruta aparte de
 * web/viaticos para no chocar con web/viaticos/:id.
 */
@ApiTags('Web: gastos y viáticos')
@Controller('web/viaticos-configuracion')
@UseGuards(SesionWebGuard)
export class ConfiguracionViaticosWebController {
  constructor(
    private readonly config: ConfiguracionViaticoService,
    private readonly grupos: GruposPermisosService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Cuentas contables con su estado, tipo de nota de la legalización y días de alerta',
  })
  @ApiResponse({ status: 403, description: '{ error: "Solo el administrador…" }' })
  leer(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.config.leer(actor);
  }

  @Put()
  @ApiOperation({ summary: 'Guarda la configuración (todo o nada; la cuenta vacía se quita)' })
  @ApiBody({
    schema: {
      example: {
        cuentas: {
          GASTOSVIATICOS_CUENTA_ANTICIPO: '13301501',
          GASTOSVIATICOS_CUENTA_CXC: '13659501',
          GASTOSVIATICOS_CUENTA_EXCESO: '23359501',
        },
        tipoNota: null,
        diasAlerta: 15,
      },
    },
  })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.config.guardar(actor, cuerpo);
  }

  @Get('permisos')
  @ApiOperation({
    summary:
      'Guía de permisos del módulo: qué permite cada uno, quién lo tiene y grupos de ejemplo',
  })
  async permisos(@UsuarioActual() actor: UsuarioAutenticado) {
    const titulares = actor.admin
      ? await this.grupos.titularesDeModulo('gastosviaticos', actor.entity)
      : new Map<string, { grupos: string[]; usuarios: number }>();
    return this.config.permisos(actor, titulares);
  }
}
