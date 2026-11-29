import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  CatalogoPosService,
  type CodigoOperativoLegado,
  CodigosOperativosService,
  contabilizadorHttp,
  PromocionesService,
  RegistroProductosService,
} from '@erp/domain/productos';
import { AppConfig, entradaLaravel, phpEntero, responderJsonPhp } from '@erp/shared';

/** Rutas de productos del POS (integrospos). Mantienen las URLs de apipos. */
@ApiTags('Productos POS')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos/products')
@UseGuards(ApiKeyGuard)
export class ProductosPosController {
  constructor(
    private readonly codigosOperativos: CodigosOperativosService,
    private readonly catalogo: CatalogoPosService,
    private readonly promociones: PromocionesService,
    private readonly registro: RegistroProductosService,
    private readonly config: AppConfig,
  ) {}

  private readonly logger = new Logger('ProductosPos');

  /** Portado de CodigoOperativoController@getCodigosOperativos (apipos). */
  @Get('codigosOperativos')
  @ApiOperation({ summary: 'Codigos operativos activos con su producto o servicio asociado' })
  @ApiResponse({ status: 200, description: 'Codigos ordenados del mas reciente al mas antiguo' })
  listarCodigosOperativos(): Promise<CodigoOperativoLegado[]> {
    return this.codigosOperativos.activos();
  }

  /** Portado de ProductoController@listarProductosApp (apipos). */
  @Post('searchProducto')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Busca productos del POS con precios, promociones, stock y retenciones',
  })
  async buscar(
    @Query() q: unknown,
    @Body() c: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // Host de la petición (detrás de Apache, el reenviado): arma la URL de las imágenes, como apipos.
    responderJsonPhp(res, await this.catalogo.buscar(entradaLaravel(q, c), req.hostname));
  }

  /** Portado de ProductosController@getProductosByPromo (apipos). */
  @Post('getProductosByPromo/:idPromo')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Productos de una promoción en formato POS y los clientes a los que aplica',
  })
  async porPromocion(
    @Param('idPromo') idPromo: string,
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.catalogo.porPromocion(
        phpEntero(idPromo),
        entradaLaravel(q, c),
        usuario.id,
        req.hostname,
      ),
    );
  }

  /** Portado de ProductosController@promocionesEspeciales (apipos). */
  @Post('promocionesEspeciales')
  @HttpCode(200)
  @ApiOperation({ summary: 'Promociones "compra X lleva Y con descuento" (tipo 4)' })
  async especiales(@Query() q: unknown, @Body() c: unknown, @Res() res: Response): Promise<void> {
    const entrada = entradaLaravel(q, c);
    responderJsonPhp(res, await this.promociones.especiales(phpEntero(entrada.idPromo ?? 0)));
  }

  /** Portado de ProductosController@validarProducto (apipos). */
  @Post('validateProduct')
  @HttpCode(200)
  @ApiOperation({ summary: 'Valida que la ref y los códigos de barras no sean de otro producto' })
  @ApiResponse({ status: 401, description: '{ message } con el producto que ya los usa' })
  validar(@Query() q: unknown, @Body() c: unknown): Promise<{ msg: string }> {
    return this.catalogo.validar(entradaLaravel(q, c));
  }

  /** Portado de ProductosController@createProductPos (apipos): crea o edita (con idProducto). */
  @Post('postCreateProduct')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crea o edita un producto del POS (y corrige su stock si se envía)' })
  @ApiResponse({
    status: 200,
    description: '{ status: 1, msg, idProduct?, stock?, contabilizacion? }',
  })
  @ApiResponse({
    status: 401,
    description: '{ message } datos inválidos, ref/código repetido o sin permiso',
  })
  async guardar(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // La API del ERP: DOLIBARR_URL o, como apipos, el mismo esquema y host de la petición.
    const base = this.config.dolibarrUrl || `${req.protocol}://${req.get('host') ?? req.hostname}`;
    const contabilizar = contabilizadorHttp(base, req.get('DOLAPIKEY') ?? '', this.logger);
    responderJsonPhp(
      res,
      await this.registro.guardar(entradaLaravel(q, c), usuario.id, contabilizar),
    );
  }
}
