import { Body, Controller, HttpCode, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { CambiosPrecioService } from '@erp/domain/productos';

/**
 * Cambios de precio (pantalla Precios del módulo Precios de integros): propuestas de las compras y
 * cambios manuales. Listar exige «Ver listado de Precios» (precios.price.read); confirmar,
 * descartar y etiquetado, «Crear/Actualizar Precios» (precios.price.write). integros no revisaba
 * ninguno.
 */
@ApiTags('Web: cambios de precio')
@Controller('web/precios/cambios')
@UseGuards(SesionWebGuard)
@PermisoWeb('precios.price.read')
export class CambiosPrecioWebController {
  constructor(private readonly cambios: CambiosPrecioService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado con grilla del servidor (pendientes: estado 1 y 2)' })
  consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cambios.consultar(actor, cuerpo);
  }

  @Post(':id/confirmar')
  @HttpCode(200)
  @PermisoWeb('precios.price.write')
  @ApiOperation({ summary: 'Fija el precio propuesto (o el corregido) y deja la fila confirmada' })
  confirmar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cambios.confirmar(actor, id, cuerpo);
  }

  @Post(':id/descartar')
  @HttpCode(200)
  @PermisoWeb('precios.price.write')
  @ApiOperation({ summary: 'Descarta el cambio (estado 4)' })
  descartar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cambios.descartar(actor, id);
  }

  @Post(':id/etiquetado')
  @HttpCode(200)
  @PermisoWeb('precios.price.write')
  @ApiOperation({ summary: 'Marca o desmarca el etiquetado' })
  etiquetado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cambios.etiquetado(actor, id, cuerpo);
  }
}
