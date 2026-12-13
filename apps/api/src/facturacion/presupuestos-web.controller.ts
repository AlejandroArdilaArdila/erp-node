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
  StreamableFile,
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
  FacturaDesdePresupuestoService,
  PresupuestosDocumentoService,
  PresupuestosEdicionService,
  PresupuestosService,
  type TienePermisoFactura,
} from '@erp/domain/facturacion';
import type { CorreoEncolado, PreparacionCorreo } from '@erp/domain/correo';
import { PedidoDesdePresupuestoService } from '@erp/domain/pedidos';

/**
 * Presupuestos de la aplicación web: listado, ficha, edición del borrador (crear, líneas, validar,
 * volver a borrador, eliminar) y cierre (firmado con su pedido de venta, no firmado, facturado,
 * reabrir), PDF (formato cotizacion_simple), envío por correo y la factura en borrador desde el
 * presupuesto firmado. Permiso de Dolibarr «Leer presupuestos»; cada escritura exige además el
 * suyo (la factura, «Crear facturas»). La validación de la factura (DIAN) sigue en Dolibarr.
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
    private readonly pedidos: PedidoDesdePresupuestoService,
    private readonly documento: PresupuestosDocumentoService,
    private readonly factura: FacturaDesdePresupuestoService,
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

  @Post('consulta/resumen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Indicadores (KPI) del listado de presupuestos con los filtros de la grilla',
  })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.presupuestos.resumen(actor, cuerpo, await this.tiene(actor));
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

  @Post(':id/cerrar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cerrar como firmado (crea el pedido de venta) o no firmado' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        estado: { type: 'string', enum: ['firmado', 'no_firmado'] },
        nota: { type: 'string', nullable: true },
      },
    },
  })
  async cerrar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.cerrar(actor, id, cuerpo, await this.tiene(actor), this.pedidos);
  }

  @Post(':id/facturado')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clasificar como facturado un presupuesto firmado' })
  async facturado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.clasificarFacturado(actor, id, await this.tiene(actor));
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reabrir (vuelve a validado)' })
  async reabrir(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.reabrir(actor, id, await this.tiene(actor));
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'PDF del presupuesto (formato cotizacion_simple de integros)' })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const r = await this.documento.pdf(actor, id, await this.tiene(actor));
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/correo')
  @ApiOperation({
    summary:
      'Correo del presupuesto para el panel «Enviar por correo»: cuenta, destinatarios, plantilla (la predeterminada o ?plantilla=id) con sus variables, PDF e historial',
  })
  async prepararCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('plantilla') plantilla?: string,
  ): Promise<PreparacionCorreo> {
    const elegida = plantilla && /^\d+$/.test(plantilla) ? Number(plantilla) : null;
    return this.documento.prepararCorreo(actor, id, await this.tiene(actor), elegida);
  }

  @Post(':id/correo')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Dejar el correo del presupuesto en la cola (con el PDF si se elige) y registrar el evento',
  })
  @ApiBody({
    schema: {
      example: {
        para: ['cliente@ejemplo.com'],
        cc: [],
        cco: [],
        asunto: 'Propuesta comercial PR2612-0001',
        html: '<p>…</p>',
        adjuntos: ['pdf'],
      },
    },
  })
  async enviarCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    return this.documento.enviarCorreo(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id/factura')
  @ApiOperation({
    summary:
      'Formulario de la factura desde el presupuesto firmado: condiciones, cuentas, contactos, CIIU, tipos y líneas',
  })
  async formularioFactura(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.factura.formulario(actor, id, await this.tiene(actor));
  }

  @Post(':id/factura')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crear la factura en borrador desde el presupuesto firmado' })
  @ApiBody({
    schema: {
      example: {
        fecha: '2026-12-07',
        condicionPago: 2,
        cuenta: 3,
        contacto: null,
        lineas: [10, 11],
        notaPublica: '',
        notaPrivada: '',
        ciiu: '1011',
        tipoFactura: '1',
      },
    },
  })
  async crearFactura(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.factura.crear(actor, id, cuerpo, await this.tiene(actor));
  }
}
