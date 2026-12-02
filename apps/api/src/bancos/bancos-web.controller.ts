import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { BancosWebService, type CuentaFila, type FichaCuenta } from '@erp/domain/bancos';
import { archivoDocumento } from '../comun/archivo-documento.js';

/** Bancos y cajas de la aplicación web (apps/web, ADR 0009). Solo consulta, por ahora. */
@ApiTags('Web: bancos y cajas')
@Controller('web/bancos')
@UseGuards(SesionWebGuard)
@PermisoWeb('banque.lire')
export class BancosWebController {
  constructor(private readonly bancos: BancosWebService) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de cuentas bancarias y cajas, con su saldo (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['abierta'] }],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: CuentaFila[]; total: number }> {
    return this.bancos.consultar(actor.entity, cuerpo);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de la cuenta' })
  @ApiResponse({ status: 404, description: '{ error: "La cuenta no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaCuenta> {
    return this.bancos.ficha(actor, id);
  }

  @Get(':id/movimientos')
  @ApiOperation({
    summary:
      'Movimientos, recientes primero, con el saldo después de cada uno (desde, cantidad, fechaDesde, fechaHasta)',
  })
  movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query()
    consulta: { desde?: string; cantidad?: string; fechaDesde?: string; fechaHasta?: string },
  ) {
    return this.bancos.movimientos(actor, id, consulta);
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la cuenta (documents/bank/<ref>)' })
  listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.bancos.listarDocumentos(actor, id);
  }

  @Get(':id/documentos/:nombre')
  @ApiOperation({
    summary: 'Descargar un documento (?ver=1: vista previa de imágenes, PDF y texto)',
  })
  async descargarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.bancos.abrirDocumento(actor, id, nombre), ver);
  }
}
