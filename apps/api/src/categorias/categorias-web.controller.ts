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
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type CategoriaWeb,
  CategoriasWebService,
  type ElementoCategoria,
  type EliminableCategoria,
  type FichaCategoria,
  type TienePermisoCategoria,
  type TipoCategoriaWeb,
} from '@erp/domain/categorias';

/** Categorías de la aplicación web (apps/web, ADR 0009). API nueva, no el contrato de apipos. */
@ApiTags('Web: categorías')
@Controller('web/categorias')
@UseGuards(SesionWebGuard)
@PermisoWeb('categorie.lire')
export class CategoriasWebController {
  constructor(
    private readonly categorias: CategoriasWebService,
    private readonly sesiones: SesionWebService,
  ) {}

  /** Permisos de quien consulta (elementos de cada tipo). */
  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCategoria> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get('tipos')
  @ApiOperation({ summary: 'Tipos de categoría con su módulo encendido y su total' })
  async tipos(@UsuarioActual() actor: UsuarioAutenticado): Promise<TipoCategoriaWeb[]> {
    return this.categorias.tipos(actor, await this.tiene(actor));
  }

  @Get()
  @ApiOperation({ summary: 'Todas las categorías de un tipo (lista plana con idPadre y totales)' })
  @ApiResponse({ status: 400, description: '{ error: "Tipo de categoría inválido." }' })
  arbol(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('tipo') tipo: string | undefined,
  ): Promise<CategoriaWeb[]> {
    return this.categorias.arbol(actor, tipo);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de la categoría (con su ruta desde la raíz)' })
  @ApiResponse({ status: 404, description: '{ error: "La categoría no existe." }' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaCategoria> {
    return this.categorias.ficha(actor, id, await this.tiene(actor));
  }

  @Post()
  @PermisoWeb('categorie.creer')
  @ApiOperation({ summary: 'Crear categoría' })
  @ApiBody({
    schema: {
      example: { tipo: 'producto', nombre: 'Lácteos', idPadre: 5, color: '#aaaaff', visible: true },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } nombre repetido en el mismo nivel' })
  async crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<FichaCategoria> {
    return this.categorias.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Put(':id')
  @PermisoWeb('categorie.creer')
  @ApiOperation({ summary: 'Editar o mover categoría' })
  async actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaCategoria> {
    return this.categorias.actualizar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id/eliminable')
  @PermisoWeb('categorie.supprimer')
  @ApiOperation({ summary: '¿Se puede eliminar? (sin elementos ni promociones)' })
  eliminable(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<EliminableCategoria> {
    return this.categorias.eliminable(actor, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('categorie.supprimer')
  @ApiOperation({ summary: 'Eliminar categoría (las subcategorías pasan al padre)' })
  @ApiResponse({ status: 409, description: '{ error } tiene elementos o promociones' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.categorias.eliminar(actor, id);
  }

  // ── Elementos ───────────────────────────────────────────────────────────────────────────

  @Get(':id/elementos')
  @ApiOperation({ summary: 'Elementos de la categoría (paginado, con búsqueda)' })
  async elementos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { buscar?: string; desde?: string; cantidad?: string },
  ): Promise<{ total: number; elementos: ElementoCategoria[] }> {
    return this.categorias.elementos(actor, id, consulta, await this.tiene(actor));
  }

  @Get(':id/candidatos')
  @PermisoWeb('categorie.creer')
  @ApiOperation({ summary: 'Elementos que se pueden agregar (búsqueda, 30 como máximo)' })
  async candidatos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('buscar') buscar: string | undefined,
  ): Promise<ElementoCategoria[]> {
    return this.categorias.candidatos(actor, id, buscar, await this.tiene(actor));
  }

  @Post(':id/elementos')
  @HttpCode(200)
  @PermisoWeb('categorie.creer')
  @ApiOperation({ summary: 'Agregar elementos a la categoría' })
  @ApiBody({ schema: { example: { ids: [120, 121] } } })
  async vincular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<{ agregados: number }> {
    return this.categorias.vincular(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/elementos/quitar')
  @HttpCode(200)
  @PermisoWeb('categorie.creer')
  @ApiOperation({ summary: 'Quitar elementos de la categoría' })
  @ApiBody({ schema: { example: { ids: [120] } } })
  async desvincular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<{ quitados: number }> {
    return this.categorias.desvincular(actor, id, cuerpo, await this.tiene(actor));
  }
}
