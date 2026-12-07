import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { PresupuestosService, type TienePermisoFactura } from '@erp/domain/facturacion';

/** Presupuestos de la aplicación web (listado y ficha). Permiso de Dolibarr «Leer presupuestos». */
@ApiTags('Web: presupuestos')
@Controller('web/presupuestos')
@UseGuards(SesionWebGuard)
@PermisoWeb('propale.lire')
export class PresupuestosWebController {
  constructor(
    private readonly presupuestos: PresupuestosService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoFactura> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado con grilla del servidor y totales de lo filtrado' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.presupuestos.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha: cabecera, líneas y facturas creadas desde el presupuesto' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.presupuestos.ficha(actor, id, await this.tiene(actor));
  }
}
