import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { TerminalUsuarioService, type VistaTerminal } from '@erp/domain/pos';
import { z } from 'zod';

/**
 * Pestaña Terminal POS de la ficha de usuario en la aplicación web (reemplaza
 * integrospos/backend/terminal/fiche.php). Permiso de Dolibarr: integrospos.terminal.write, el
 * mismo que muestra la pestaña.
 */
@ApiTags('Web: usuarios')
@Controller('web/usuarios/:id/terminal')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrospos.terminal.write')
export class TerminalUsuarioWebController {
  constructor(private readonly terminales: TerminalUsuarioService) {}

  @Get()
  @ApiOperation({
    summary: 'Terminal del usuario, código sugerido y opciones (bodegas, resoluciones)',
  })
  consultar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<VistaTerminal> {
    return this.terminales.consultar(actor, id);
  }

  @Put()
  @ApiOperation({ summary: 'Crear (si no tiene) o modificar la terminal; avisa a los POS' })
  @ApiBody({
    schema: {
      example: {
        nombre: 'Caja 1',
        idBodega: 2,
        datafonoCodigoTerminal: null,
        datafonoIdCajero: null,
        datafonoNumeroCaja: null,
        idResolucionFactura: 1,
        idResolucionPos: null,
        idResolucionBorrador: 1,
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: '{ error } en uso, o modo sucursales/selección de caja',
  })
  guardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<VistaTerminal> {
    return this.terminales.guardar(actor, id, cuerpo);
  }

  @Put('uso')
  @ApiOperation({ summary: 'Marcar en uso (bloquear) o liberar la terminal' })
  @ApiBody({ schema: { example: { enUso: false } } })
  cambiarUso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<VistaTerminal> {
    const r = z
      .object({ enUso: z.boolean() })
      .strict()
      .safeParse(cuerpo ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: 'Dato inválido (enUso).' });
    }
    return this.terminales.cambiarUso(actor, id, r.data.enUso);
  }

  @Delete()
  @ApiOperation({ summary: 'Eliminar la terminal (sin tickets, facturas, cierres ni movimientos)' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<VistaTerminal> {
    return this.terminales.eliminar(actor, id);
  }
}
