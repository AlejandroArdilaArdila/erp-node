import { archivoDocumento } from '../comun/archivo-documento.js';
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
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  AdministracionUsuariosService,
  type Eliminable,
  GruposPermisosService,
  PermisoWeb,
  PestanasUsuarioService,
  SesionWebGuard,
  SesionWebService,
  type TienePermiso,
  UsuarioActual,
  type UsuarioAutenticado,
  type UsuarioFicha,
  type UsuarioFila,
  type VistaPermisos,
} from '@erp/domain/auth';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';

/**
 * Administración de usuarios de la aplicación web (apps/web, ADR 0009). API nueva, no el contrato
 * de apipos. Permisos de Dolibarr: leer user.user.lire, crear/editar/activar user.user.creer,
 * clave user.user.password, eliminar user.user.supprimer. Nunca devuelve claves, api_key ni PIN.
 */
@ApiTags('Web: usuarios')
@Controller('web/usuarios')
@UseGuards(SesionWebGuard)
@PermisoWeb('user.user.lire')
export class UsuariosWebController {
  constructor(
    private readonly usuarios: AdministracionUsuariosService,
    private readonly permisos: GruposPermisosService,
    private readonly pestanas: PestanasUsuarioService,
    private readonly sesiones: SesionWebService,
  ) {}

  /** Permisos de quien consulta, para las reglas que dependen de ellos (notas, eventos…). */
  private async tiene(actor: UsuarioAutenticado): Promise<TienePermiso> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get()
  @ApiOperation({ summary: 'Usuarios de la entidad (activos primero)' })
  async listar(@UsuarioActual() actor: UsuarioAutenticado): Promise<{ usuarios: UsuarioFila[] }> {
    return { usuarios: await this.usuarios.listar(actor) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha del usuario' })
  @ApiResponse({ status: 404, description: '{ error: "El usuario no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<UsuarioFicha> {
    return this.usuarios.ficha(actor, id);
  }

  @Post()
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Crear usuario (queda activo)' })
  @ApiBody({
    schema: {
      example: {
        login: 'j.perez',
        nombre: 'Juana',
        apellido: 'Pérez',
        correo: 'juana@empresa.co',
        telefono: null,
        movil: '3001234567',
        cargo: 'Cajera',
        admin: false,
        empleado: true,
        idSupervisor: null,
        clave: '********',
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Ficha del usuario creado' })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  @ApiResponse({ status: 409, description: '{ error: "El usuario \\"x\\" ya existe." }' })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<UsuarioFicha> {
    return this.usuarios.crear(actor, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Editar usuario (mismos campos que crear, sin la clave)' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<UsuarioFicha> {
    return this.usuarios.actualizar(actor, id, cuerpo);
  }

  @Put(':id/estado')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Activar o desactivar (desactivar cierra sus sesiones)' })
  @ApiBody({ schema: { example: { activo: false } } })
  cambiarEstado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<UsuarioFicha> {
    return this.usuarios.cambiarEstado(actor, id, cuerpo);
  }

  @Put(':id/clave')
  @HttpCode(204)
  @PermisoWeb('user.user.password')
  @ApiOperation({
    summary: 'Cambiar la clave (cierra las sesiones del usuario si no es uno mismo)',
  })
  @ApiBody({ schema: { example: { clave: '********' } } })
  cambiarClave(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<void> {
    return this.usuarios.cambiarClave(actor, id, cuerpo);
  }

  @Get(':id/eliminable')
  @PermisoWeb('user.user.supprimer')
  @ApiOperation({ summary: '¿Se puede eliminar? (no debe tener ningún registro en el ERP)' })
  eliminable(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<Eliminable> {
    return this.usuarios.eliminable(actor, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('user.user.supprimer')
  @ApiOperation({ summary: 'Eliminar usuario sin registros (409 con el motivo si los tiene)' })
  @ApiResponse({
    status: 409,
    description: '{ error: "Tiene registros en: … Desactívelo en su lugar." }',
  })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.usuarios.eliminar(actor, id);
  }

  // ── Permisos ─────────────────────────────────────────────────────────────────────────────

  @Get(':id/permisos')
  @ApiOperation({ summary: 'Permisos por módulo: concedidos directamente y heredados de grupos' })
  permisosDe(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<VistaPermisos> {
    return this.permisos.permisosDeUsuario(actor, id);
  }

  @Put(':id/permisos/modulo/:modulo')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Conceder todos los permisos de un módulo' })
  concederModulo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('modulo') modulo: string,
  ): Promise<VistaPermisos> {
    return this.permisos.cambiarPermisos(actor, { tipo: 'usuario', id }, 'conceder', { modulo });
  }

  @Delete(':id/permisos/modulo/:modulo')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Quitar todos los permisos de un módulo' })
  quitarModulo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('modulo') modulo: string,
  ): Promise<VistaPermisos> {
    return this.permisos.cambiarPermisos(actor, { tipo: 'usuario', id }, 'quitar', { modulo });
  }

  @Put(':id/permisos/:idPermiso')
  @PermisoWeb('user.user.creer')
  @ApiOperation({
    summary: 'Conceder un permiso (y el "leer" del que depende, como en el ERP clásico)',
  })
  concederPermiso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idPermiso', ParseIntPipe) idPermiso: number,
  ): Promise<VistaPermisos> {
    return this.permisos.cambiarPermisos(actor, { tipo: 'usuario', id }, 'conceder', { idPermiso });
  }

  @Delete(':id/permisos/:idPermiso')
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Quitar un permiso (quitar un "leer" quita lo que depende de él)' })
  quitarPermiso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idPermiso', ParseIntPipe) idPermiso: number,
  ): Promise<VistaPermisos> {
    return this.permisos.cambiarPermisos(actor, { tipo: 'usuario', id }, 'quitar', { idPermiso });
  }

  // ── Grupos ───────────────────────────────────────────────────────────────────────────────

  @Get(':id/grupos')
  @ApiOperation({ summary: 'Grupos del usuario' })
  async grupos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ grupos: Array<{ id: number; nombre: string }> }> {
    return { grupos: await this.permisos.gruposDeUsuario(actor, id) };
  }

  @Put(':id/grupos/:idGrupo')
  @HttpCode(204)
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Agregar el usuario a un grupo' })
  agregarAGrupo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGrupo', ParseIntPipe) idGrupo: number,
  ): Promise<void> {
    return this.permisos.cambiarMiembro(actor, idGrupo, id, 'agregar');
  }

  @Delete(':id/grupos/:idGrupo')
  @HttpCode(204)
  @PermisoWeb('user.user.creer')
  @ApiOperation({ summary: 'Quitar el usuario de un grupo' })
  quitarDeGrupo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGrupo', ParseIntPipe) idGrupo: number,
  ): Promise<void> {
    return this.permisos.cambiarMiembro(actor, idGrupo, id, 'quitar');
  }

  // ── Notas, eventos y tokens ──────────────────────────────────────────────────────────────

  @Get(':id/notas')
  @ApiOperation({ summary: 'Notas pública y privada' })
  async notas(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.pestanas.notas(actor, id, await this.tiene(actor));
  }

  @Put(':id/notas')
  @ApiOperation({
    summary: 'Guardar notas (user.user.creer, o el propio usuario con user.self.creer)',
  })
  @ApiBody({ schema: { example: { publica: 'Turno de la mañana', privada: null } } })
  async guardarNotas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.pestanas.guardarNotas(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id/eventos')
  @ApiOperation({
    summary:
      'Eventos: asignados al usuario (como en el ERP clásico) o sobre el usuario (?filtro=sobre)',
  })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { filtro?: string; desde?: string; cantidad?: string },
  ) {
    return this.pestanas.eventos(actor, id, consulta, await this.tiene(actor));
  }

  @Get(':id/tokens')
  @ApiOperation({ summary: 'Tokens API del usuario (sin el token: solo su terminación)' })
  async tokens(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.pestanas.tokens(actor, id, await this.tiene(actor));
  }

  @Delete(':id/tokens/:idToken')
  @ApiOperation({ summary: 'Revocar un token API' })
  async revocarToken(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idToken', ParseIntPipe) idToken: number,
  ) {
    return this.pestanas.revocarToken(actor, id, idToken, await this.tiene(actor));
  }

  // ── Documentos ───────────────────────────────────────────────────────────────────────────

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos del usuario (carpeta documents/users/<id> del ERP)' })
  async documentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pestanas.documentos(actor, id, await this.tiene(actor));
  }

  @Post(':id/documentos')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir un documento (campo "archivo"; máximo MAIN_UPLOAD_DOC)' })
  @ApiResponse({ status: 409, description: '{ error: "Ya existe un documento …" }' })
  @ApiResponse({ status: 413, description: 'Archivo demasiado grande' })
  async subirDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.pestanas.subirDocumento(actor, id, archivo, await this.tiene(actor));
  }

  @Get(':id/documentos/:nombre')
  @ApiOperation({
    summary: 'Descargar un documento (?ver=1: vista previa de imágenes, PDF y texto)',
  })
  async descargarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.pestanas.abrirDocumento(actor, id, nombre), ver);
  }

  @Delete(':id/documentos/:nombre')
  @ApiOperation({ summary: 'Eliminar un documento' })
  async eliminarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
  ) {
    return this.pestanas.eliminarDocumento(actor, id, nombre, await this.tiene(actor));
  }
}
