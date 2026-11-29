import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  ApiKeyGuard,
  DirectorioUsuariosService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type AperturaLegado,
  AperturasCajaService,
  type CajaHoyLegado,
  CierreCajaService,
  RegistroCajaService,
} from '@erp/domain/pos';
import { ProductosService } from '@erp/domain/productos';
import { entradaLaravel, phpTrim, responderJsonPhp } from '@erp/shared';
import type { Response } from 'express';

/**
 * Apertura y cierre de caja del POS. Mantiene las URLs de apipos
 * (AperturaCierreController); todas requieren DOLAPIKEY.
 */
@ApiTags('AperturaCierre')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos/cashcontrol')
@UseGuards(ApiKeyGuard)
export class CajaController {
  constructor(
    private readonly aperturas: AperturasCajaService,
    private readonly cierres: CierreCajaService,
    private readonly registro: RegistroCajaService,
    private readonly productos: ProductosService,
    private readonly directorio: DirectorioUsuariosService,
  ) {}

  /** Portado de AperturaCierreController@cajasHoy (apipos). */
  @Post('cajasHoy')
  @HttpCode(200)
  @ApiOperation({ summary: 'Aperturas de caja de hoy del usuario' })
  @ApiBody({ schema: { example: { fk_user: 1 } } })
  @ApiResponse({ status: 200, description: 'Listado de aperturas de hoy' })
  @ApiResponse({ status: 400, description: '{ error: "El campo fk_user es requerido" }' })
  @ApiResponse({ status: 403, description: 'fk_user no es el usuario de la DOLAPIKEY' })
  cajasHoy(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CajaHoyLegado[]> {
    return this.aperturas.cajasHoy(entradaLaravel(query, cuerpo), usuario);
  }

  /** Portado de AperturaCierreController@movimientos (apipos). */
  @Post('movimientos')
  @HttpCode(200)
  @ApiOperation({ summary: 'Entradas y salidas de efectivo de una caja y/o de un usuario' })
  @ApiBody({ schema: { example: { fk_caja_local: 'CAJA-LOCAL-001', byUser: 1, cerrado: true } } })
  @ApiResponse({ status: 200, description: '{ fk_caja_local, total, movimientos }' })
  @ApiResponse({ status: 400, description: '{ error: "Se requiere fk_caja_local o byUser" }' })
  @ApiResponse({
    status: 404,
    description: '{ error: "No se encontró la caja con ref_local: ..." }',
  })
  async movimientos(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    const resultado = await this.aperturas.movimientos(
      entradaLaravel(query, cuerpo),
      usuario,
      (ids) => this.productos.etiquetasPorIds(ids),
    );
    // json_encode de PHP: orden de las claves y números de metodos_pago como en apipos.
    responderJsonPhp(res, resultado);
  }

  /** Portado de AperturaCierreController@getCierreCaja (apipos), con sumas exactas. */
  @Post('getCierreCaja')
  @HttpCode(200)
  @ApiOperation({ summary: 'Datos para el cuadre de la caja abierta del usuario' })
  @ApiBody({ schema: { example: { idTerminal: 1, device: 'DEVICE-01' } } })
  @ApiResponse({ status: 200, description: 'Totales de ventas, medios de pago y movimientos' })
  @ApiResponse({ status: 403, description: '{ error: "NO SE ENCONTRÓ APERTURA DE CAJA ACTIVA" }' })
  async getCierreCaja(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.cierres.cierre(entradaLaravel(query, cuerpo), usuario));
  }

  /** Portado de AperturaCierreController@entradaCaja (apipos). */
  @Post('aperturaCaja')
  @HttpCode(200)
  @ApiOperation({ summary: 'Registra la apertura de caja (idempotente por fk_caja_local)' })
  @ApiBody({
    schema: {
      example: {
        fk_user: 1,
        base: 100000,
        fecha: '2026-11-29T08:00:00',
        fk_caja_local: 'CAJA-LOCAL-001',
        deviceid: 'DEVICE-01',
        id_almacen: 7,
        id_turno: 1,
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Apertura registrada, o la existente con ese ref_local',
  })
  @ApiResponse({
    status: 403,
    description:
      '{ error: "La caja ya se encuentra abierta [...]. Debe cerrar la caja actual..." }',
  })
  aperturaCaja(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<AperturaLegado> {
    return this.registro.abrir(entradaLaravel(query, cuerpo), usuario);
  }

  /** Portado de AperturaCierreController@cajaObservacion (apipos). */
  @Post('cajaObservacion')
  @HttpCode(200)
  @ApiOperation({ summary: 'Agrega una observación al historial de una caja' })
  @ApiBody({
    schema: {
      example: { fk_caja_local: 'CAJA-LOCAL-001', observacion: 'Faltante', device: 'PC-1' },
    },
  })
  @ApiResponse({ status: 200, description: '{ status, message, observacion: [...] }' })
  @ApiResponse({
    status: 400,
    description: '{ error: "Se requieren fk_caja_local y observacion" }',
  })
  @ApiResponse({
    status: 404,
    description: '{ error: "No se encontró la caja con ref_local: ..." }',
  })
  async cajaObservacion(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.registro.agregarObservacion(entradaLaravel(query, cuerpo), usuario),
    );
  }

  /** Portado de AperturaCierreController@cierreCaja (apipos). */
  @Post('cierreCaja')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cierra la caja y devuelve el informe de cierre (idempotente)' })
  @ApiBody({
    schema: {
      example: {
        fk_caja_local: 'CAJA-LOCAL-001',
        fecha: '2026-11-29T20:00:00',
        deviceid: 'DEVICE-01',
        cajero: 250000,
        efectivo_entregado: 150000,
        datos: '{"billetes": []}',
        cierreCaja: { totalVentas: 250000, ventasTotales: [{ idMetodo: 1, valor: 150000 }] },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Cierre realizado, con el informe en `cierre`' })
  @ApiResponse({ status: 401, description: '{ error: "No se encontró ninguna caja abierta ..." }' })
  async cierreCaja(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    const resultado = await this.registro.cerrar(
      entradaLaravel(query, cuerpo),
      usuario,
      async (id) => {
        // trim(firstname . ' ' . lastname), como full_name de DolibarrUser.
        const u = (await this.directorio.nombresPorIds([id])).get(id);
        return phpTrim(`${u?.nombre ?? ''} ${u?.apellido ?? ''}`);
      },
    );
    responderJsonPhp(res, resultado);
  }
}
