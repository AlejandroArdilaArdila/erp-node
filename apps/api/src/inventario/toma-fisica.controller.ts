import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiKeyGuard,
  PermisosService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { type PermisoToma, TomaFisicaService } from '@erp/domain/inventario';
import { entradaLaravel, phpEnteroDeEntrada, responderJsonPhp } from '@erp/shared';

/**
 * Toma física de inventario (app Android). Mantiene las URLs de apipos
 * (TomaFisicaController); todas requieren DOLAPIKEY. Las fallas de negocio
 * responden 200 con { success: false, message }, como el módulo original.
 */
@ApiTags('TomaFisica')
@ApiSecurity('DolApiKey')
@Controller('api.php/integros/tomafisica')
@UseGuards(ApiKeyGuard)
export class TomaFisicaController {
  constructor(
    private readonly tomas: TomaFisicaService,
    private readonly permisos: PermisosService,
  ) {}

  /** `rights->integros->tomafisica-><sub>` de Dolibarr; el administrador siempre puede. */
  private permiso(usuario: UsuarioAutenticado): PermisoToma {
    return async (sub) =>
      usuario.admin || this.permisos.tieneDerecho(usuario.id, 'tomafisica', sub);
  }

  /** Portado de TomaFisicaController@guardarLinea (apipos). */
  @Post('guardarLinea')
  @HttpCode(200)
  @ApiOperation({ summary: 'Guarda (o borra, con tomafisica vacío) el conteo de un producto' })
  async guardarLinea(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.tomas.guardarLinea(entradaLaravel(q, c), usuario, this.permiso(usuario)),
    );
  }

  /** Portado de TomaFisicaController@tomaActivaUsuario (apipos). */
  @Post('tomaActivaUsuario')
  @HttpCode(200)
  @ApiOperation({ summary: 'Almacenes y números de toma con conteo en curso del usuario' })
  async tomaActiva(
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.tomas.tomasActivas(usuario.id));
  }

  /** Portado de TomaFisicaController@temporalTomaFisica (apipos). */
  @Post('temporalTomaFisica')
  @HttpCode(200)
  @ApiOperation({ summary: 'Catálogo con la existencia y el conteo en curso, para la grilla' })
  async catalogo(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.tomas.catalogo(entradaLaravel(q, c), usuario, this.permiso(usuario)),
    );
  }

  /** Portado de TomaFisicaController@inicializarToma (apipos). */
  @Post('inicializarToma')
  @HttpCode(200)
  @ApiOperation({ summary: 'Borra el conteo en curso del usuario en el almacén y número de toma' })
  async inicializar(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.tomas.inicializar(entradaLaravel(q, c), usuario, this.permiso(usuario)),
    );
  }

  /** Portado de TomaFisicaController@cerrarToma (apipos). */
  @Post('cerrarToma')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Cierra la toma: encabezado TOMA-#######, líneas y corrección de stock',
  })
  async cerrar(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.tomas.cerrar(entradaLaravel(q, c), usuario, this.permiso(usuario)),
    );
  }

  /** Portado de TomaFisicaController@exportPdfToma (apipos). */
  @Post('exportPdfToma')
  @HttpCode(200)
  @ApiOperation({ summary: 'PDF de una toma cerrada (application/pdf); si falla, JSON' })
  @ApiResponse({ status: 200, description: 'PDF, o { success: false, message }' })
  async pdf(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    const entrada = entradaLaravel(q, c);
    const r = await this.tomas.pdf(phpEnteroDeEntrada(entrada.idtoma ?? 0), this.permiso(usuario));
    if (!r.success) {
      responderJsonPhp(res, r);
      return;
    }
    res
      .status(200)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${r.archivo}"`,
        'Content-Length': String(r.contenido.length),
      })
      .send(r.contenido);
  }
}
