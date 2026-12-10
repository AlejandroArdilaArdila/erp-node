import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { CategoriasWebService } from '@erp/domain/categorias';
import { CategoriasTiendaService } from '@erp/domain/tienda-en-linea';

/**
 * Tienda en línea · Categorías de la tienda (reemplaza custom/integrosecommerce/admin/categorias.php).
 * Solo administradores, como el ERP actual (lo revisa el servicio). Las categorías de la tienda se
 * leen de su API (solo GET).
 */
@ApiTags('Web: tienda en línea')
@Controller('web/tienda-en-linea/categorias')
@UseGuards(SesionWebGuard)
export class CategoriasTiendaWebController {
  constructor(
    private readonly categorias: CategoriasTiendaService,
    private readonly erp: CategoriasWebService,
  ) {}

  /** Categorías de productos del ERP (la tienda no importa el dominio de categorías). */
  private arbol(actor: UsuarioAutenticado) {
    return this.erp.arbol(actor, 'producto');
  }

  @Get()
  @ApiOperation({ summary: 'Categorías de productos del ERP con su categoría de la tienda' })
  @ApiResponse({ status: 403, description: '{ error: "No autorizado" } no es administrador' })
  async pantalla(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.categorias.pantalla(actor, await this.arbol(actor));
  }

  @Put()
  @ApiOperation({
    summary: 'Guarda las asociaciones que cambian (y deja pendientes sus productos)',
  })
  @ApiBody({
    schema: { example: { cambios: [{ id: 12, valor: 'despensa/arroz' }], reenviar: true } },
  })
  @ApiResponse({ status: 503, description: '{ error } no se pudieron leer las de la tienda' })
  async guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.categorias.guardar(actor, cuerpo, await this.arbol(actor));
  }

  @Post('asociar-por-nombre')
  @HttpCode(200)
  @ApiOperation({ summary: 'Asocia por nombre (sin tildes) las que aún no tienen' })
  async asociarPorNombre(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.categorias.asociarPorNombre(actor, await this.arbol(actor));
  }
}
