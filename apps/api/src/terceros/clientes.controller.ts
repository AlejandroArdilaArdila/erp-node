import { Body, Controller, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, PermisoGuard, RequierePermiso } from '@erp/domain/auth';
import { type ClienteLegado, ClientesService } from '@erp/domain/terceros';
import { entradaLaravel } from '@erp/shared';

/** Clientes del POS. Mantiene las URLs de apipos (ClientesController). */
@ApiTags('Clientes')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos')
@UseGuards(ApiKeyGuard, PermisoGuard)
export class ClientesController {
  constructor(private readonly clientes: ClientesService) {}

  /** Portado de ClientesController@listarClientesApp (apipos). */
  @Post('customers/clients')
  @HttpCode(200)
  @RequierePermiso({
    perms: 'backend',
    subperms: 'read',
    mensaje: 'Este usuario no tiene permisos para esta acción',
  })
  @ApiOperation({ summary: 'Busca clientes por id, documento, nombre o vendedor' })
  @ApiBody({
    schema: { example: { byNombre: 'juan', byDocument: '', orderBy: 'nom', limit: 20 } },
  })
  @ApiResponse({ status: 200, description: 'Lista de clientes con datos tributarios y puntos' })
  @ApiResponse({ status: 401, description: 'Sin DOLAPIKEY o sin el permiso backend/read' })
  listar(@Query() query: unknown, @Body() cuerpo: unknown): Promise<ClienteLegado[]> {
    return this.clientes.listar(entradaLaravel(query, cuerpo));
  }
}
