import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  CLAVES_WIDGET,
  NO_MIGRADOS,
  PERIODOS,
  TableroService,
  type WidgetCatalogo,
} from '@erp/domain/informes';

/**
 * Tablero de inicio de la aplicación web (apps/web, ADR 0009): versión nueva de los widgets de la
 * página de inicio de Dolibarr. API nueva, no el contrato de apipos. Cada widget exige su propio
 * permiso de Dolibarr (el del widget original); el catálogo devuelve solo los permitidos.
 */
@ApiTags('Web: tablero')
@Controller('web/tablero')
@UseGuards(SesionWebGuard)
export class TableroWebController {
  constructor(private readonly tablero: TableroService) {}

  @Get()
  @ApiOperation({ summary: 'Widgets del tablero que el usuario puede ver, en orden' })
  @ApiResponse({
    status: 200,
    description:
      '{ widgets: [{ clave, titulo, descripcion, icono, ancho, periodo?, permisos, reemplaza }], noMigrados }',
  })
  async catalogo(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<{ widgets: WidgetCatalogo[]; noMigrados: Record<string, string> }> {
    return { widgets: await this.tablero.catalogo(usuario), noMigrados: NO_MIGRADOS };
  }

  @Get(':clave')
  @ApiOperation({ summary: 'Datos de un widget (montos como texto decimal exacto)' })
  @ApiParam({ name: 'clave', enum: CLAVES_WIDGET })
  @ApiQuery({ name: 'periodo', required: false, enum: PERIODOS })
  @ApiResponse({ status: 400, description: '{ error: "Periodo inválido (…)." }' })
  @ApiResponse({ status: 403, description: 'Sin el permiso del widget' })
  @ApiResponse({ status: 404, description: '{ error: "El widget no existe." }' })
  datos(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Param('clave') clave: string,
    @Query('periodo') periodo?: string,
  ): Promise<unknown> {
    return this.tablero.datos(usuario, clave, periodo);
  }
}
