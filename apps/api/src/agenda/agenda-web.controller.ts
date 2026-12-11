import { Controller, Get, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { AgendaService, type TienePermisoAgenda } from '@erp/domain/agenda';

/**
 * Agenda de la aplicación web (reemplaza comm/action/index.php y list.php, consulta): calendario
 * de eventos, automáticos agrupados y ficha. Exige «Leer los eventos propios»; los de los demás,
 * con «Leer los eventos de los demás» (lo revisa el servicio).
 */
@ApiTags('Web: agenda')
@Controller('web/agenda')
@UseGuards(SesionWebGuard)
@PermisoWeb('agenda')
export class AgendaWebController {
  constructor(
    private readonly agenda: AgendaService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoAgenda> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get()
  @ApiOperation({
    summary:
      'Eventos del rango (desde, hasta AAAA-MM-DD; máximo 62 días), automáticos por día y ' +
      'categoría y pendientes del usuario. usuario = mios | todos | id; tercero = id',
  })
  @ApiResponse({ status: 403, description: '{ error } sin permiso de ver la agenda' })
  async vista(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
    @Query('usuario') usuario?: string,
    @Query('tercero') tercero?: string,
  ) {
    return this.agenda.vista(actor, await this.tiene(actor), { desde, hasta, usuario, tercero });
  }

  @Get('automaticos')
  @ApiOperation({ summary: 'Eventos automáticos del rango, de una categoría o de todas' })
  async automaticos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
    @Query('usuario') usuario?: string,
    @Query('tercero') tercero?: string,
    @Query('categoria') categoria?: string,
  ) {
    return this.agenda.automaticos(actor, await this.tiene(actor), {
      desde,
      hasta,
      usuario,
      tercero,
      categoria,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de un evento' })
  @ApiResponse({ status: 404, description: '{ error } no existe o no lo puede ver' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.agenda.ficha(actor, await this.tiene(actor), id);
  }
}
