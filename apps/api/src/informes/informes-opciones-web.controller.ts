import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { type OpcionesInformes, OpcionesInformesService } from '@erp/domain/informes';

/**
 * Listas de los parámetros de los informes web (usuarios, categorías, centros de costo) con
 * cualquier permiso de informes: las pantallas de categorías y usuarios piden otros permisos.
 */
@ApiTags('Web: informes')
@Controller('web/informes')
@UseGuards(SesionWebGuard)
export class InformesOpcionesWebController {
  constructor(private readonly opciones: OpcionesInformesService) {}

  @Get('opciones')
  @PermisoWeb('informes.informes')
  @ApiOperation({ summary: 'Opciones de los parámetros de los informes' })
  @ApiResponse({
    status: 200,
    description:
      '{ usuarios, categoriasProducto, categoriasProveedor, centrosCosto: [{ id, texto }], centroCostoActivo }',
  })
  consultar(@UsuarioActual() actor: UsuarioAutenticado): Promise<OpcionesInformes> {
    return this.opciones.opciones(actor.entity);
  }
}
