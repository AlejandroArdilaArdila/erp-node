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
  AdministracionUsuariosService,
  type Eliminable,
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
  type UsuarioFicha,
  type UsuarioFila,
} from '@erp/domain/auth';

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
  constructor(private readonly usuarios: AdministracionUsuariosService) {}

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
}
