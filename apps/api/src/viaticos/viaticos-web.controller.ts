import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  SolicitudesViaticoService,
  type TienePermisoViatico,
  ViaticosService,
} from '@erp/domain/viaticos';

/**
 * Gastos y viáticos de la aplicación web (reemplaza custom/gastosviaticos: viaticos_list.php y
 * detalle_viatico.php, consulta). Permiso del módulo «Entrar al módulo y ver el listado»; la ficha
 * exige además «Abrir la ficha de un viático». Sin «Ver los viáticos de todos», solo los propios.
 */
@ApiTags('Web: gastos y viáticos')
@Controller('web/viaticos')
@UseGuards(SesionWebGuard)
@PermisoWeb('gastosviaticos.solicitudes.show_list_viaticos')
export class ViaticosWebController {
  constructor(
    private readonly viaticos: ViaticosService,
    private readonly solicitudes: SolicitudesViaticoService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoViatico> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de viáticos (grilla del servidor)' })
  @ApiBody({ schema: { example: { desde: 0, cantidad: 50, filtros: [], orden: [] } } })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.viaticos.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Get('resumen')
  @ApiOperation({
    summary: 'Tarjetas: por aprobar, sin legalizar, saldo abierto, vencidos y legalizado del año',
  })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.viaticos.resumen(actor, await this.tiene(actor));
  }

  @Get('opciones')
  @ApiOperation({ summary: 'Solicitantes que se pueden elegir y permisos de aprobar y anular' })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.solicitudes.opciones(actor, await this.tiene(actor));
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Crear la solicitud (borrador, solicitado o, con «Aprobar», aprobado)' })
  @ApiBody({
    schema: {
      example: {
        idSolicitante: 7,
        montoSolicitado: '500000',
        descripcion: 'Viaje a Medellín',
        fechaSolicitud: '2026-12-10',
        estado: 1,
      },
    },
  })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.solicitudes.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Editar la solicitud y cambiar su estado: solicitar, aprobar (monto y fecha) o anular. Solo cambia lo que se envía',
  })
  @ApiBody({
    schema: { example: { estado: 2, montoAprobado: '450000', fechaAprobacion: '2026-12-10' } },
  })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.solicitudes.editar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar un viático en borrador, solicitado o aprobado' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.solicitudes.eliminar(actor, id, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ficha: totales, gastos, documentos contables, asiento, revisión para legalizar, historial y cobro por nómina',
  })
  @ApiResponse({ status: 404, description: 'No existe o es de otra entidad' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.viaticos.ficha(actor, id, await this.tiene(actor));
  }
}
