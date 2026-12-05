import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { type TienePermisoToma, TomaFisicaService, TomaWebService } from '@erp/domain/inventario';

const CLAVE = { idAlmacen: 2, numeroToma: 1, idConcepto: 1 };

/**
 * Toma física con concepto de la aplicación web (tomaFisica.php de integros). Los permisos
 * (integros.tomafisica.*) los revisa el servicio en cada acción, como integros.
 */
@ApiTags('Web: toma física')
@Controller('web/stock/toma')
@UseGuards(SesionWebGuard)
export class TomaWebController {
  constructor(
    private readonly tomas: TomaWebService,
    private readonly tomaPos: TomaFisicaService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoToma> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get('catalogos')
  @ApiOperation({ summary: 'Almacenes abiertos, conceptos activos y configuración del precio' })
  async catalogos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.tomas.catalogos(actor, await this.tiene(actor));
  }

  @Get('pendientes')
  @ApiOperation({ summary: 'Tomas en curso del usuario en un almacén (número y concepto)' })
  async pendientes(@UsuarioActual() actor: UsuarioAutenticado, @Query('almacen') almacen: string) {
    return this.tomas.pendientes(actor, Number(almacen) || 0, await this.tiene(actor));
  }

  @Post('productos')
  @HttpCode(200)
  @ApiOperation({ summary: 'Productos del almacén con su conteo (grilla)' })
  @ApiBody({
    schema: {
      example: { clave: CLAVE, grilla: { desde: 0, cantidad: 50 }, categorias: [], conteo: 'con' },
    },
  })
  async productos(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tomas.productos(actor, cuerpo, await this.tiene(actor));
  }

  @Post('totales')
  @HttpCode(200)
  @ApiOperation({ summary: 'Totales de la toma (lo no contado cuenta como cero físico)' })
  async totales(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tomas.totales(actor, cuerpo, await this.tiene(actor));
  }

  @Post('linea')
  @HttpCode(200)
  @ApiOperation({ summary: 'Guardar el conteo de un producto (sin cantidad: borrarlo)' })
  @ApiBody({ schema: { example: { ...CLAVE, idProducto: 120, cantidad: '12' } } })
  @ApiResponse({
    status: 409,
    description: '{ error } contado por otro usuario u otra toma pendiente',
  })
  async linea(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tomas.guardarLinea(actor, cuerpo, await this.tiene(actor));
  }

  @Post('inicializar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Inicializar la toma: vacía, o en cero con enCero: true' })
  async inicializar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tomas.inicializar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('resumen')
  @HttpCode(200)
  @ApiOperation({ summary: 'Totales de lo contado y las 5 mayores diferencias (antes de cerrar)' })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tomas.resumen(actor, cuerpo, await this.tiene(actor));
  }

  @Post('cerrar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cerrar la toma: TOMA-xxxxxxx y corrección de stock' })
  @ApiBody({
    schema: { example: { ...CLAVE, categorias: [], observacion: 'Conteo de fin de mes' } },
  })
  async cerrar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tomas.cerrar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('historial')
  @HttpCode(200)
  @ApiOperation({ summary: 'Tomas cerradas (grilla)' })
  async historial(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tomas.historial(actor, cuerpo, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Toma cerrada con sus líneas' })
  async detalle(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.tomas.detalle(actor, id, await this.tiene(actor));
  }

  @Post(':id/anular')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anular la toma: revierte sus correcciones de stock' })
  async anular(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.tomas.anular(actor, id, await this.tiene(actor));
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'PDF de la toma cerrada (integros.tomafisica.pdf_export)' })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const tiene = await this.tiene(actor);
    const r = await this.tomaPos.pdf(id, (sub) =>
      Promise.resolve(tiene(`integros.tomafisica.${sub}`)),
    );
    if (!r.success) {
      throw new HttpException(
        { error: r.message },
        r.message.includes('permiso') ? HttpStatus.FORBIDDEN : HttpStatus.NOT_FOUND,
      );
    }
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename="${r.archivo}"`,
    });
  }
}
