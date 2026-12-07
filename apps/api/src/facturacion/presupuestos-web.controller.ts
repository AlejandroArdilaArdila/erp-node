import {
  Body,
  Controller,
  Get,
  Delete,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  PresupuestosEdicionService,
  PresupuestosService,
  type TienePermisoFactura,
} from '@erp/domain/facturacion';

/**
 * Presupuestos de la aplicación web: listado, ficha y edición del borrador (crear, líneas, validar,
 * volver a borrador, eliminar). Permiso de Dolibarr «Leer presupuestos»; cada escritura exige además
 * el suyo. Cerrar, facturar, PDF y correo siguen en integros.
 */
@ApiTags('Web: presupuestos')
@Controller('web/presupuestos')
@UseGuards(SesionWebGuard)
@PermisoWeb('propale.lire')
export class PresupuestosWebController {
  constructor(
    private readonly presupuestos: PresupuestosService,
    private readonly edicion: PresupuestosEdicionService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoFactura> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado con grilla del servidor y totales de lo filtrado' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.presupuestos.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Get('opciones')
  @ApiOperation({ summary: 'Condiciones y modos de pago, y días de validez por defecto' })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.edicion.opciones(actor, await this.tiene(actor));
  }

  @Get('clientes')
  @ApiOperation({ summary: 'Buscar clientes activos (mínimo 2 letras)' })
  async clientes(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.edicion.buscarClientes(actor, q, await this.tiene(actor));
  }

  @Get('productos')
  @ApiOperation({ summary: 'Buscar productos en venta con su precio (mínimo 2 letras)' })
  async productos(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.edicion.buscarProductos(actor, q, await this.tiene(actor));
  }

  @Post()
  @ApiOperation({ summary: 'Crear un presupuesto en borrador' })
  @ApiBody({ schema: { example: { idCliente: 12, fecha: '2026-12-07', refCliente: 'COT-9' } } })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.edicion.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha: cabecera, líneas y facturas creadas desde el presupuesto' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    const tiene = await this.tiene(actor);
    const ficha = await this.presupuestos.ficha(actor, id, tiene);
    return { ...ficha, acciones: await this.edicion.acciones(actor, ficha, tiene) };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cambiar la cabecera (validado: solo ref. del cliente y notas)' })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.editarCabecera(actor, id, cuerpo, await this.tiene(actor));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar el presupuesto' })
  async borrar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.borrar(actor, id, await this.tiene(actor));
  }

  @Post(':id/lineas')
  @ApiOperation({ summary: 'Agregar una línea (borrador)' })
  @ApiBody({ schema: { example: { idProducto: 40, cantidad: '2', descuento: '5' } } })
  async agregarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.agregarLinea(actor, id, cuerpo, await this.tiene(actor));
  }

  @Patch(':id/lineas/:idLinea')
  @ApiOperation({ summary: 'Editar una línea (borrador)' })
  async editarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.editarLinea(actor, id, idLinea, cuerpo, await this.tiene(actor));
  }

  @Delete(':id/lineas/:idLinea')
  @ApiOperation({ summary: 'Eliminar una línea (borrador)' })
  async borrarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ) {
    return this.edicion.borrarLinea(actor, id, idLinea, await this.tiene(actor));
  }

  @Post(':id/validar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Validar (borrador → validado, con su número)' })
  async validar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.validar(actor, id, await this.tiene(actor));
  }

  @Post(':id/borrador')
  @HttpCode(200)
  @ApiOperation({ summary: 'Volver a borrador un presupuesto validado' })
  async aBorrador(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.aBorrador(actor, id, await this.tiene(actor));
  }
}
