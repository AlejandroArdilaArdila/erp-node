import { Body, Controller, Delete, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  ApiKeyGuard,
  DirectorioUsuariosService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { CotizacionesService, type FuentesCotizacion } from '@erp/domain/facturacion';
import { ProductosService } from '@erp/domain/productos';
import { TercerosService } from '@erp/domain/terceros';
import { entradaLaravel } from '@erp/shared';

/** Cotizaciones del POS (borradores provisionales). Mantiene las URLs de apipos. */
@ApiTags('Cotizaciones')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos')
@UseGuards(ApiKeyGuard)
export class CotizacionesController {
  private readonly fuentes: FuentesCotizacion;

  constructor(
    private readonly cotizaciones: CotizacionesService,
    directorio: DirectorioUsuariosService,
    terceros: TercerosService,
    productos: ProductosService,
  ) {
    // Consultas de otros dominios que facturación no puede importar (ver FuentesCotizacion).
    this.fuentes = {
      usuarios: (ids) => directorio.nombresPorIds(ids),
      clientes: (ids) => terceros.basicosPorIds(ids),
      productos: (ids) => productos.basicosPorIds(ids),
      preciosVigentes: (ids) => productos.preciosVigentes(ids),
    };
  }

  /** Portado de CotizacionController@listar (apipos). */
  @Post('facturepos/cotizacion/list')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cotizaciones guardadas (borradores provisionales)' })
  listar(@Query() q: unknown, @Body() c: unknown) {
    return this.cotizaciones.listar(entradaLaravel(q, c), this.fuentes);
  }

  /** Portado de CotizacionController@detalle (apipos). */
  @Post('facturepos/cotizacion/detalle')
  @HttpCode(200)
  @ApiOperation({ summary: 'Items de una cotización con el precio vigente de cada producto' })
  detalle(@Query() q: unknown, @Body() c: unknown) {
    return this.cotizaciones.detalle(entradaLaravel(q, c), this.fuentes);
  }

  /** Portado de CotizacionController@refPorRefLocal (apipos). */
  @Post('facturepos/cotizacion/refPorRefLocal')
  @HttpCode(200)
  @ApiOperation({ summary: 'ref de la cotización provisional de un refLocal' })
  refPorRefLocal(@Query() q: unknown, @Body() c: unknown) {
    return this.cotizaciones.refPorRefLocal(entradaLaravel(q, c));
  }

  /** Portado de CotizacionController@validarEstado (apipos). */
  @Post('facturepos/cotizacion/validarEstado')
  @HttpCode(200)
  @ApiOperation({ summary: 'Si la cotización está bloqueada, en pedido o ya confirmada' })
  validarEstado(@Query() q: unknown, @Body() c: unknown) {
    return this.cotizaciones.validarEstado(entradaLaravel(q, c), this.fuentes);
  }

  /** Portado de CotizacionController@actualizarEncabezado (apipos). */
  @Post('facturepos/cotizacion/encabezado')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cambia el cliente y/o la nota privada de una cotización' })
  @ApiResponse({ status: 409, description: 'Ya no es provisional o está en pedido' })
  @ApiResponse({ status: 422, description: 'Datos inválidos' })
  encabezado(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ) {
    return this.cotizaciones.actualizarEncabezado(entradaLaravel(q, c), usuario, this.fuentes);
  }

  /** Portado de CotizacionController@auditoria (apipos). */
  @Post('pos/factures/auditoria')
  @HttpCode(200)
  @ApiOperation({ summary: 'Historial de la cotización (ya no se guarda: siempre vacío)' })
  auditoria(@Query() q: unknown, @Body() c: unknown) {
    return this.cotizaciones.auditoria(entradaLaravel(q, c));
  }

  /** Portado de CotizacionController@bloqueoCotizacion (apipos). */
  @Post('facturepos/bloqueoCotizacion')
  @HttpCode(200)
  @ApiOperation({ summary: 'Marca quién edita la cotización (idUsuario > 0) o la libera (0)' })
  @ApiResponse({ status: 400, description: 'La tiene otro usuario' })
  bloquear(@Query() q: unknown, @Body() c: unknown, @UsuarioActual() usuario: UsuarioAutenticado) {
    return this.cotizaciones.bloquear(entradaLaravel(q, c), usuario, this.fuentes);
  }

  /** Portado de CotizacionController@eliminarItem (apipos). */
  @Delete('pos/factures/item/:factura/:item')
  @HttpCode(200)
  @ApiOperation({ summary: 'Quita la línea de un producto de la cotización' })
  eliminarItem(
    @Param('factura') factura: string,
    @Param('item') item: string,
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ) {
    return this.cotizaciones.eliminarItem(entradaLaravel(q, c), usuario, { factura, item });
  }

  /** Portado de CotizacionController@eliminarFactura (apipos). */
  @Delete('pos/factures')
  @HttpCode(200)
  @ApiOperation({ summary: 'Elimina una cotización en borrador' })
  @ApiResponse({ status: 400, description: 'No se pudo eliminar (fila del procedimiento)' })
  @ApiResponse({ status: 409, description: 'Bloqueada por otro usuario (B16)' })
  eliminarFactura(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ) {
    return this.cotizaciones.eliminarFactura(entradaLaravel(q, c), usuario);
  }
}
