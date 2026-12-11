import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { AgendaEdicionService, AgendaService, type TienePermisoAgenda } from '@erp/domain/agenda';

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
    private readonly edicion: AgendaEdicionService,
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

  @Get('opciones')
  @ApiOperation({ summary: 'Tipos de evento, usuarios activos y si puede crear' })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.edicion.opciones(actor, await this.tiene(actor));
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Buscar terceros activos para el evento (q, mínimo 2 letras)' })
  async terceros(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.edicion.buscarTerceros(actor, await this.tiene(actor), q);
  }

  @Get('terceros/:id/contactos')
  @ApiOperation({ summary: 'Contactos activos del tercero' })
  async contactos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.contactos(actor, await this.tiene(actor), id);
  }

  @Post()
  @ApiOperation({
    summary:
      'Crear un evento: tipo, titulo, todoElDia, inicio, fin, porcentaje, prioridad, lugar, ' +
      'idTercero, idContacto, asignados (el primero es el propietario), nota',
  })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  @ApiResponse({ status: 403, description: '{ error } sin permiso de crear eventos' })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.edicion.crear(actor, await this.tiene(actor), cuerpo);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Modificar un evento (mismos campos que crear)' })
  @ApiResponse({ status: 409, description: '{ error } evento automático' })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.editar(actor, await this.tiene(actor), id, cuerpo);
  }

  @Patch(':id/fechas')
  @ApiOperation({ summary: 'Mover el evento (arrastrar en el calendario): inicio y fin' })
  async mover(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.mover(actor, await this.tiene(actor), id, cuerpo);
  }

  @Patch(':id/hecho')
  @ApiOperation({ summary: 'Marcar hecho ({ hecho: true }, 100 %) o por hacer ({ hecho: false })' })
  async hecho(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.marcarHecho(actor, await this.tiene(actor), id, cuerpo);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Eliminar un evento' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.eliminar(actor, await this.tiene(actor), id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de un evento' })
  @ApiResponse({ status: 404, description: '{ error } no existe o no lo puede ver' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.agenda.ficha(actor, await this.tiene(actor), id);
  }
}
