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
  type FichaGrupo,
  type GrupoFila,
  GruposPermisosService,
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
  type VistaPermisos,
} from '@erp/domain/auth';

/**
 * Grupos de usuarios de la aplicación web (reemplaza user/group/list.php, card.php y perms.php de
 * Dolibarr). Ver con user.user.lire, crear/editar/miembros/permisos con user.user.creer y eliminar
 * con user.user.supprimer.
 */
@ApiTags('Web: grupos de usuarios')
@Controller('web/grupos')
@UseGuards(SesionWebGuard)
@PermisoWeb('user.user.lire')
export class GruposWebController {
  constructor(private readonly grupos: GruposPermisosService) {}

  @Get()
  @ApiOperation({ summary: 'Grupos con su cantidad de miembros y de permisos' })
  async listar(@UsuarioActual() actor: UsuarioAutenticado): Promise<{ grupos: GrupoFila[] }> {
    return { grupos: await this.grupos.listarGrupos(actor) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha del grupo con sus miembros' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaGrupo> {
    return this.grupos.fichaGrupo(actor, id);
  }

  @Post()
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Crear grupo' })
  @ApiBody({ schema: { example: { nombre: 'Cajeros', nota: 'Permisos del POS' } } })
  @ApiResponse({ status: 409, description: '{ error: "Ya existe un grupo …" }' })
  crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown): Promise<FichaGrupo> {
    return this.grupos.crearGrupo(actor, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Editar nombre y nota del grupo' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaGrupo> {
    return this.grupos.actualizarGrupo(actor, id, cuerpo);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('user.user.supprimer')
  @ApiOperation({ summary: 'Eliminar grupo (sus permisos y membresías; los usuarios quedan)' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.grupos.eliminarGrupo(actor, id);
  }

  @Put(':id/miembros/:idUsuario')
  @HttpCode(204)
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Agregar un usuario al grupo' })
  agregarMiembro(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ): Promise<void> {
    return this.grupos.cambiarMiembro(actor, id, idUsuario, 'agregar');
  }

  @Delete(':id/miembros/:idUsuario')
  @HttpCode(204)
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Quitar un usuario del grupo' })
  quitarMiembro(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ): Promise<void> {
    return this.grupos.cambiarMiembro(actor, id, idUsuario, 'quitar');
  }

  @Get(':id/permisos')
  @ApiOperation({ summary: 'Permisos del grupo por módulo' })
  permisos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<VistaPermisos> {
    return this.grupos.permisosDeGrupo(actor, id);
  }

  @Put(':id/permisos/modulo/:modulo')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Conceder al grupo todos los permisos de un módulo' })
  concederModulo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('modulo') modulo: string,
  ): Promise<VistaPermisos> {
    return this.grupos.cambiarPermisos(actor, { tipo: 'grupo', id }, 'conceder', { modulo });
  }

  @Delete(':id/permisos/modulo/:modulo')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Quitar al grupo todos los permisos de un módulo' })
  quitarModulo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('modulo') modulo: string,
  ): Promise<VistaPermisos> {
    return this.grupos.cambiarPermisos(actor, { tipo: 'grupo', id }, 'quitar', { modulo });
  }

  @Put(':id/permisos/:idPermiso')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Conceder un permiso al grupo (y el "leer" del que depende)' })
  concederPermiso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idPermiso', ParseIntPipe) idPermiso: number,
  ): Promise<VistaPermisos> {
    return this.grupos.cambiarPermisos(actor, { tipo: 'grupo', id }, 'conceder', { idPermiso });
  }

  @Delete(':id/permisos/:idPermiso')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Quitar un permiso al grupo' })
  quitarPermiso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idPermiso', ParseIntPipe) idPermiso: number,
  ): Promise<VistaPermisos> {
    return this.grupos.cambiarPermisos(actor, { tipo: 'grupo', id }, 'quitar', { idPermiso });
  }
}
