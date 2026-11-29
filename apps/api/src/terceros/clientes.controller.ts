import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  ApiKeyGuard,
  PermisoGuard,
  RequierePermiso,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { ProductosService } from '@erp/domain/productos';
import {
  CarteraClientesService,
  type ClienteLegado,
  ClientesService,
  PuntosService,
  type RedencionLegado,
  type GuardarClienteLegado,
  RegistroClientesService,
} from '@erp/domain/terceros';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';
import type { Response } from 'express';

/** Clientes del POS. Mantiene las URLs de apipos (ClientesController). */
@ApiTags('Clientes')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos')
@UseGuards(ApiKeyGuard, PermisoGuard)
export class ClientesController {
  constructor(
    private readonly clientes: ClientesService,
    private readonly registro: RegistroClientesService,
    private readonly cartera: CarteraClientesService,
    private readonly puntos: PuntosService,
    private readonly productos: ProductosService,
  ) {}

  /** Portado de ClientesController@listarClientesApp (apipos). */
  @Post('customers/clients')
  @HttpCode(200)
  @RequierePermiso({
    perms: 'backend',
    subperms: 'read',
    mensaje: 'Este usuario no tiene permisos para esta acción',
  })
  @ApiOperation({ summary: 'Busca clientes por id, documento, nombre o vendedor' })
  @ApiBody({
    schema: { example: { byNombre: 'juan', byDocument: '', orderBy: 'nom', limit: 20 } },
  })
  @ApiResponse({ status: 200, description: 'Lista de clientes con datos tributarios y puntos' })
  @ApiResponse({ status: 401, description: 'Sin DOLAPIKEY o sin el permiso backend/read' })
  listar(@Query() query: unknown, @Body() cuerpo: unknown): Promise<ClienteLegado[]> {
    return this.clientes.listar(entradaLaravel(query, cuerpo));
  }

  /** Portado de ClientesController@guardarClientePos (apipos): crea o actualiza. */
  @Post(['customers/createClientPos', 'customers/updateClientPos'])
  @HttpCode(200)
  @RequierePermiso({
    perms: 'backend',
    subperms: 'read',
    mensaje: 'Este usuario no tiene permisos para esta acción',
  })
  @ApiOperation({ summary: 'Crea un cliente, o lo actualiza si trae idCliente' })
  @ApiBody({
    schema: {
      example: {
        nombreCliente: 'Juan Pérez',
        documento: '79889591',
        tipoDocumento: '2',
        direccion: 'Calle 1',
        correo: 'juan@correo.co',
        telefono: '3001234567',
        codeCiudad: '11001',
        departamento: 'Bogotá',
        codeDepto: '11',
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ status: 1, msg, idClient? }' })
  @ApiResponse({ status: 401, description: 'Sin permiso, datos inválidos o documento repetido' })
  guardar(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<GuardarClienteLegado> {
    return this.registro.guardar(entradaLaravel(query, cuerpo), usuario);
  }

  /** Portado de ClientesController@getClientPendingInvoices (apipos). */
  @Post('pos/client/pendingInvoices')
  @HttpCode(200)
  @RequierePermiso({
    perms: 'backend',
    subperms: 'read',
    mensaje: 'Este usuario no tiene permisos para esta acción',
  })
  @ApiOperation({
    summary: 'Cartera pendiente y cupo de un cliente (o de todos los clientes con cupo)',
  })
  @ApiBody({ schema: { example: { documentoId: '79889591' } } })
  @ApiResponse({ status: 200, description: '{ status: 200, cliente, facturas_pendientes }' })
  @ApiResponse({ status: 404, description: 'No hay cliente con ese documento' })
  async facturasPendientes(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @Res() res: Response,
  ): Promise<void> {
    // json_encode de PHP: los montos con los mismos números que apipos.
    responderJsonPhp(res, await this.cartera.pendientes(entradaLaravel(query, cuerpo)));
  }

  /** Portado de ClientesController@redimirPuntos (apipos). */
  @Post('puntosfidelizacion/redimirPuntos')
  @HttpCode(200)
  @ApiOperation({ summary: 'Redime puntos de fidelización del cliente (status 0 = redimidos)' })
  @ApiBody({ schema: { example: { puntos: 100, idCliente: 3, idProducto: 15, idUser: 1 } } })
  @ApiResponse({ status: 200, description: '{ message, status, fecha }' })
  redimirPuntos(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RedencionLegado> {
    return this.puntos.redimir(entradaLaravel(query, cuerpo), usuario);
  }

  /** Portado de ClientesController@productoPuntos (apipos): 401 si no existe. */
  @Post('puntosfidelizacion/productoPuntos')
  @ApiOperation({ summary: 'Producto redimible por puntos, por referencia o código de barras' })
  @ApiBody({ schema: { example: { producto: 'REF-001' } } })
  @ApiResponse({ status: 200, description: 'El producto existe' })
  @ApiResponse({ status: 401, description: 'No existe (mismo cuerpo con existe: false)' })
  async productoPuntos(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const resultado = await this.productos.productoPuntos(entradaLaravel(query, cuerpo));
    res.status(resultado.existe ? 200 : 401).json(resultado);
  }
}
