import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { PedidosService } from '@erp/domain/pedidos';
import { PreciosEventoService } from '@erp/domain/productos';
import { AccesosProveedorService } from '@erp/domain/terceros';
import {
  entradaLaravel,
  LimiteSolicitudes,
  LimiteSolicitudesGuard,
  phpString,
  phpTrim,
  responderJsonPhp,
} from '@erp/shared';

/** `->whereNumber('idProveedor')` de Laravel: otro valor no coincide con la ruta (404). */
function idDeRuta(valor: string): number {
  if (!/^\d+$/.test(valor)) throw new NotFoundException();
  return Number(valor);
}

/**
 * Portal de proveedores (IntegrosoneController de apipos). Rutas públicas en
 * apipos: el login no lleva DOLAPIKEY y las demás validan la DOLAPIKEY del
 * propio proveedor (llx_integros_usuario_proveedor), no la de un usuario de
 * llx_user. Mismos límites de solicitudes que apipos (`throttle`).
 */
@ApiTags('Integrosone')
@Controller()
@UseGuards(LimiteSolicitudesGuard)
export class PortalProveedoresController {
  constructor(
    private readonly accesos: AccesosProveedorService,
    private readonly precios: PreciosEventoService,
    private readonly pedidos: PedidosService,
  ) {}

  /** Portado de IntegrosoneController@loginProveedor (apipos). */
  @Post('custom/integrosone/proveedores/login')
  @LimiteSolicitudes(10)
  @ApiOperation({ summary: 'Login de un contacto de proveedor: devuelve su APIKEY y sus datos' })
  @ApiResponse({ status: 401, description: 'Credenciales inválidas o acceso inactivo' })
  @ApiResponse({ status: 403, description: 'El acceso no tiene api_key' })
  @ApiResponse({ status: 422, description: 'Faltan parámetros' })
  async login(@Query() q: unknown, @Body() c: unknown, @Res() res: Response): Promise<void> {
    const r = await this.accesos.login(entradaLaravel(q, c));
    responderJsonPhp(res, r.cuerpo, r.status);
  }

  /** Portado de IntegrosoneController@productosProveedor (apipos). */
  @Get('api.php/integrosone/proveedores/:idProveedor/productos')
  @LimiteSolicitudes(60)
  @ApiSecurity('DolApiKey')
  @ApiOperation({ summary: 'Productos con precio por evento del proveedor' })
  async productos(
    @Param('idProveedor') id: string,
    @Headers('dolapikey') apiKey: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const idProveedor = idDeRuta(id);
    const rechazo = await this.accesos.exigirApiKey(apiKey, idProveedor);
    if (rechazo) return responderJsonPhp(res, rechazo.cuerpo, rechazo.status);
    responderJsonPhp(res, await this.precios.productos(idProveedor));
  }

  /** Portado de IntegrosoneController@categoriasProveedor (apipos). */
  @Get('api.php/integrosone/proveedores/:idProveedor/categorias')
  @LimiteSolicitudes(60)
  @ApiSecurity('DolApiKey')
  @ApiOperation({ summary: 'Categorías de los productos con precio por evento del proveedor' })
  async categorias(
    @Param('idProveedor') id: string,
    @Headers('dolapikey') apiKey: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const idProveedor = idDeRuta(id);
    const rechazo = await this.accesos.exigirApiKey(apiKey, idProveedor);
    if (rechazo) return responderJsonPhp(res, rechazo.cuerpo, rechazo.status);
    responderJsonPhp(res, await this.precios.categorias(idProveedor));
  }

  /** Portado de IntegrosoneController@crearPreordenProveedor (apipos). */
  @Post('api.php/integrosone/proveedores/:idProveedor/preordenes')
  @HttpCode(200)
  @LimiteSolicitudes(30)
  @ApiSecurity('DolApiKey')
  @ApiOperation({ summary: 'Crea una preorden a nombre de customer_id' })
  @ApiResponse({ status: 409, description: 'order_reference ya existe' })
  async crearPreorden(
    @Param('idProveedor') id: string,
    @Headers('dolapikey') apiKey: string | undefined,
    @Query() q: unknown,
    @Body() c: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const idProveedor = idDeRuta(id);
    const rechazo = await this.accesos.exigirApiKey(apiKey, idProveedor);
    if (rechazo) return responderJsonPhp(res, rechazo.cuerpo, rechazo.status);
    responderJsonPhp(
      res,
      await this.pedidos.crearPreordenProveedor(entradaLaravel(q, c), idProveedor),
    );
  }

  /**
   * Portado de IntegrosoneController@preordenPdf (apipos). La preorden debe
   * haber sido creada por ese proveedor.
   *
   * Corrige apipos (S15): la ruta era abierta y el `ref` es consecutivo
   * (PRE-AAAA-NNNN): cualquiera descargaba los datos del cliente. Ahora exige
   * el token `t` del link (`pdf_url` al crear la preorden) o la DOLAPIKEY del
   * proveedor. Sin ninguno, el mismo 404 "Pre-orden no encontrada.".
   */
  @Get('api.php/integrosone/proveedores/:idProveedor/preordenes/pdf')
  @LimiteSolicitudes(30)
  @ApiOperation({ summary: 'PDF de una preorden creada por el proveedor' })
  @ApiResponse({ status: 404, description: 'Falta ref o la preorden no es de este proveedor' })
  async pdf(
    @Param('idProveedor') id: string,
    @Query('ref') refEntrada: unknown,
    @Query('t') token: unknown,
    @Headers('dolapikey') apiKey: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const idProveedor = idDeRuta(id);
    const ref = phpTrim(typeof refEntrada === 'string' ? refEntrada : phpString(refEntrada ?? ''));
    if (ref === '') {
      return responderJsonPhp(
        res,
        { success: false, message: "El parámetro 'ref' es obligatorio." },
        404,
      );
    }
    const autorizado =
      (typeof token === 'string' && this.pedidos.tokenPdfValido(idProveedor, ref, token)) ||
      (await this.accesos.apiKeyValida(apiKey, idProveedor));
    if (!autorizado) {
      return responderJsonPhp(res, { success: false, message: 'Pre-orden no encontrada.' }, 404);
    }
    const r = await this.pedidos.pdfPreorden(ref, idProveedor);
    if (!r.success) return responderJsonPhp(res, r, 404);
    res
      .status(200)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${r.filename}"`,
        'Content-Length': String(r.contenido.length),
      })
      .send(r.contenido);
  }
}
