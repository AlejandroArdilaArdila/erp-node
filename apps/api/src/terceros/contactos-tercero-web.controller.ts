import { AccesoTerceroGuard } from './acceso-tercero.guard.js';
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
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type ContactoFicha,
  ContactosTerceroService,
  type EliminableContacto,
} from '@erp/domain/terceros';

/**
 * Pestaña Contactos del tercero en la aplicación web. Permisos de Dolibarr: ver
 * societe.contact.lire, crear/editar/activar societe.contact.creer, eliminar
 * societe.contact.supprimer.
 */
@ApiTags('Web: terceros')
@Controller('web/terceros/:idTercero/contactos')
@UseGuards(SesionWebGuard, AccesoTerceroGuard)
@PermisoWeb('societe.contact.lire')
export class ContactosTerceroWebController {
  constructor(private readonly contactos: ContactosTerceroService) {}

  @Get()
  @ApiOperation({ summary: 'Contactos del tercero (públicos y los privados propios)' })
  async listar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
  ): Promise<{ contactos: ContactoFicha[] }> {
    return { contactos: await this.contactos.listar(actor, idTercero) };
  }

  @Post()
  @PermisoWeb('societe.contact.creer')
  @ApiOperation({ summary: 'Crear contacto' })
  @ApiBody({
    schema: {
      example: {
        nombre: 'Laura',
        apellido: 'Gómez',
        cargo: 'Compras',
        correo: 'laura@cliente.co',
        movil: '3001234567',
        roles: [12],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Body() cuerpo: unknown,
  ): Promise<ContactoFicha> {
    return this.contactos.crear(actor, idTercero, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('societe.contact.creer')
  @ApiOperation({ summary: 'Editar contacto (mismos campos que crear)' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ContactoFicha> {
    return this.contactos.actualizar(actor, idTercero, id, cuerpo);
  }

  @Put(':id/estado')
  @PermisoWeb('societe.contact.creer')
  @ApiOperation({ summary: 'Activar o desactivar' })
  @ApiBody({ schema: { example: { activo: false } } })
  cambiarEstado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ContactoFicha> {
    return this.contactos.cambiarEstado(actor, idTercero, id, cuerpo);
  }

  @Get(':id/eliminable')
  @PermisoWeb('societe.contact.supprimer')
  @ApiOperation({
    summary: '¿Se puede eliminar? (no debe estar en documentos, agenda ni usuarios)',
  })
  eliminable(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<EliminableContacto> {
    return this.contactos.eliminable(actor, idTercero, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('societe.contact.supprimer')
  @ApiOperation({ summary: 'Eliminar contacto sin usos (409 con el motivo si los tiene)' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTercero', ParseIntPipe) idTercero: number,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.contactos.eliminar(actor, idTercero, id);
  }
}
