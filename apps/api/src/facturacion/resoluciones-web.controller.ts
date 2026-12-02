import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { type GrupoResoluciones, ResolucionesWebService } from '@erp/domain/facturacion';

/**
 * Resoluciones de facturación de la aplicación web (reemplaza custom/integros/admin/setupFacturacion.php
 * y la copia de integrospos). Solo administradores (lo revisa el servicio). `:tipo` es el id de la
 * pestaña de integros (1 facturas, 3 notas crédito, 4 notas débito, 2 POS, 6 notas crédito POS,
 * 7 borrador, 8 notas crédito borrador, 5 documento soporte, 9 notas de ajuste).
 */
@ApiTags('Web: resoluciones de facturación')
@Controller('web/resoluciones')
@UseGuards(SesionWebGuard)
export class ResolucionesWebController {
  constructor(private readonly resoluciones: ResolucionesWebService) {}

  @Get()
  @ApiOperation({ summary: 'Resoluciones por grupo y tipo de documento' })
  listar(@UsuarioActual() actor: UsuarioAutenticado): Promise<GrupoResoluciones[]> {
    return this.resoluciones.listar(actor);
  }

  @Post(':tipo')
  @ApiOperation({ summary: 'Crear una resolución' })
  @ApiBody({
    schema: {
      example: {
        prefijo: 'FE',
        resolucion: '18764000000001',
        claveTecnica: 'abc…',
        tipoFactura: 1,
        desde: 1,
        hasta: 5000,
        fechaDesde: '2026-12-01',
        fechaHasta: '2027-12-01',
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', ParseIntPipe) tipo: number,
    @Body() cuerpo: unknown,
  ) {
    return this.resoluciones.crear(actor, tipo, cuerpo);
  }

  @Put(':tipo/:id')
  @ApiOperation({ summary: 'Editar (clave técnica vacía = se conserva la guardada)' })
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', ParseIntPipe) tipo: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.resoluciones.editar(actor, tipo, id, cuerpo);
  }

  @Post(':tipo/:id/activar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Activar' })
  activar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', ParseIntPipe) tipo: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.resoluciones.activar(actor, tipo, id, true);
  }

  @Post(':tipo/:id/desactivar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Desactivar' })
  desactivar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', ParseIntPipe) tipo: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.resoluciones.activar(actor, tipo, id, false);
  }

  @Delete(':tipo/:id')
  @ApiOperation({ summary: 'Eliminar (409 si tiene documentos o cajas que la usan)' })
  @ApiResponse({ status: 409, description: '{ error } la usan documentos o cajas' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo', ParseIntPipe) tipo: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.resoluciones.eliminar(actor, tipo, id);
  }
}
