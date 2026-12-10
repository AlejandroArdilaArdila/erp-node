import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { TiendaConfigService } from '@erp/domain/tienda-en-linea';

/**
 * Tienda en línea · Configuración (reemplaza custom/integrosecommerce/admin/setup.php). Solo
 * administradores, como el ERP actual (lo revisa el servicio). "Probar conexión" y las categorías
 * de la tienda solo leen de su API de integración.
 */
@ApiTags('Web: tienda en línea')
@Controller('web/tienda-en-linea/configuracion')
@UseGuards(SesionWebGuard)
export class ConfigTiendaWebController {
  constructor(private readonly config: TiendaConfigService) {}

  @Get()
  @ApiOperation({ summary: 'Configuración de la tienda (nunca devuelve la clave de API)' })
  @ApiResponse({ status: 403, description: '{ error: "No autorizado" } no es administrador' })
  configuracion(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.config.configuracion(actor);
  }

  @Put()
  @ApiOperation({ summary: 'Guarda la configuración (la clave vacía conserva la guardada)' })
  @ApiBody({
    schema: {
      example: {
        url: 'https://tienda.ejemplo.co',
        clave: '',
        habilitado: true,
        pausado: false,
        campos: ['nombre', 'precio', 'stock'],
        bodegas: [1],
        maxImagenes: 5,
        prefijo: 'ERP',
      },
    },
  })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.config.guardar(actor, cuerpo);
  }

  @Post('probar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Probar conexión: GET a la API de la tienda con la clave guardada' })
  probar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.config.probarConexion(actor);
  }

  @Get('categorias-tienda')
  @ApiOperation({ summary: 'Categorías de la tienda (para la categoría por defecto)' })
  categoriasTienda(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.config.categoriasTienda(actor);
  }
}
