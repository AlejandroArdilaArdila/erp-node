import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type ClienteTiendaFila,
  ClientesTiendaService,
  ColaTiendaService,
  type ResumenClientesAhora,
  type ResumenClientesEnviados,
  type ResumenClientesTienda,
  tipoCliente,
} from '@erp/domain/tienda-en-linea';

/** Marcar y encolar (permiso "Sincronizar" del módulo integrosecommerce). */
const SINCRONIZAR = 'integrosecommerce.sync';

/**
 * Tienda en línea, clientes (reemplaza custom/integrosecommerce/clientes.php).
 * `:tipo` = societe (terceros) o contact.
 */
@ApiTags('Web: tienda en línea')
@Controller('web/tienda-en-linea/clientes/:tipo')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrosecommerce.read')
@ApiParam({ name: 'tipo', enum: ['societe', 'contact'] })
export class ClientesTiendaWebController {
  constructor(
    private readonly clientes: ClientesTiendaService,
    private readonly cola: ColaTiendaService,
  ) {}

  @Get('resumen')
  @ApiOperation({ summary: 'Totales: marcados, en la tienda, pendientes y con error' })
  resumen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
  ): Promise<ResumenClientesTienda> {
    return this.clientes.resumen(tipoCliente(tipo), actor.entity);
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Terceros o contactos de la tienda y su estado en la cola (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['pendiente'] }],
      },
    },
  })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ClienteTiendaFila[]; total: number }> {
    return this.clientes.consultar(tipoCliente(tipo), actor.entity, cuerpo);
  }

  @Post('pendientes')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Marcar como pendientes (la tarea programada los envía)' })
  @ApiBody({ schema: { example: { ids: [12, 40] } } })
  @ApiResponse({ status: 404, description: '{ error } alguno de los clientes no existe' })
  pendientes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @Body() cuerpo: unknown,
  ) {
    return this.clientes.marcarPendientes(tipoCliente(tipo), actor.entity, cuerpo);
  }

  @Post('encolar-todos')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Encolar todos los marcados "Sincronizar a Ecommerce"' })
  encolarTodos(@UsuarioActual() actor: UsuarioAutenticado, @Param('tipo') tipo: string) {
    return this.clientes.encolarTodos(tipoCliente(tipo), actor.entity);
  }

  @Post('enviar')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Enviar ya a la tienda los elegidos (máximo 50)' })
  @ApiBody({ schema: { example: { ids: [12, 40] } } })
  @ApiResponse({ status: 409, description: '{ error } ya hay un envío a la tienda en curso' })
  async enviar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @Body() cuerpo: unknown,
  ): Promise<ResumenClientesAhora> {
    const t = tipoCliente(tipo);
    const ids = await this.clientes.paraEnviar(t, actor.entity, cuerpo);
    return this.cola.enviarClientesAhora(t, ids);
  }

  @Post('enviar-pendientes')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Enviar ya los clientes pendientes (terceros y contactos)' })
  @ApiResponse({ status: 409, description: '{ error } ya hay un envío a la tienda en curso' })
  enviarPendientes(@Param('tipo') tipo: string): Promise<ResumenClientesEnviados> {
    tipoCliente(tipo);
    return this.cola.enviarClientesPendientesAhora();
  }
}
