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
  Query,
  StreamableFile,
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
  type AccionesFacturaProveedor,
  FacturasProveedorEdicionService,
  type FichaFacturaProveedorWeb,
  FacturasProveedorService,
  type TienePermisoCompras,
} from '@erp/domain/compras';
import { archivoDocumento } from '../comun/archivo-documento.js';

/**
 * Facturas de proveedor de la aplicación web (apps/web, ADR 0009): consulta y, en borrador, crear
 * desde una orden de compra, cambiar la cabecera y eliminar (permisos en el servicio).
 */
@ApiTags('Web: facturas de proveedor')
@Controller('web/compras/facturas')
@UseGuards(SesionWebGuard)
@PermisoWeb('fournisseur.facture.lire')
export class FacturasProveedorWebController {
  constructor(
    private readonly facturas: FacturasProveedorService,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCompras> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de facturas de proveedor (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['pendiente', 'parcial'] }],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.facturas.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Get('columnas')
  @ApiOperation({
    summary: 'Columnas del listado además de las de siempre (y campos extra de la factura)',
  })
  async columnas(@UsuarioActual() actor: UsuarioAutenticado) {
    return (await this.facturas.columnas(actor, await this.tiene(actor))).columnas;
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ficha: líneas, egresos que la pagan, descuentos, relacionadas, órdenes de compra, DIAN y RADIAN',
  })
  @ApiResponse({ status: 404, description: '{ error } no existe o no la puede ver' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaFacturaProveedorWeb & { acciones: AccionesFacturaProveedor }> {
    const tiene = await this.tiene(actor);
    const f = await this.facturas.ficha(actor, id, tiene);
    return { ...f, acciones: this.edicion.acciones(actor, f, tiene) };
  }

  @Get('desde-orden/:idOrden')
  @ApiOperation({
    summary:
      'Factura desde una orden de compra: cabecera propuesta y, por línea, pedido, recibido, facturado y lo que se propone (lo recibido sin facturar)',
  })
  @ApiResponse({
    status: 409,
    description: '{ error } la orden no está aprobada o ya está facturada',
  })
  async propuesta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idOrden', ParseIntPipe) idOrden: number,
  ) {
    return this.edicion.propuesta(actor, idOrden, await this.tiene(actor));
  }

  @Post('desde-orden/:idOrden')
  @ApiOperation({
    summary: 'Crear la factura en borrador desde la orden con las cantidades elegidas',
  })
  @ApiBody({
    schema: {
      example: {
        refProveedor: 'FV-1234',
        fecha: '2026-12-04',
        condicionPago: 2,
        modoPago: 4,
        lineas: [{ idLinea: 10, cantidad: '40' }],
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: '{ error } ref. del proveedor repetida u orden no facturable',
  })
  async crearDesdeOrden(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idOrden', ParseIntPipe) idOrden: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.crearDesdeOrden(actor, idOrden, cuerpo, await this.tiene(actor));
  }

  @Get(':id/edicion')
  @ApiOperation({ summary: 'Cabecera editable (ids) y opciones de pago del borrador' })
  async datosEdicion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.datosEdicion(actor, id, await this.tiene(actor));
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Cambiar la cabecera del borrador: ref. del proveedor, etiqueta, fecha, vencimiento, condición y forma de pago, cuenta y notas',
  })
  @ApiResponse({ status: 409, description: '{ error } no está en borrador o ref. repetida' })
  async editarCabecera(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.editarCabecera(actor, id, cuerpo, await this.tiene(actor));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar la factura en borrador' })
  @ApiResponse({ status: 409, description: '{ error } no está en borrador' })
  async borrar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.borrar(actor, id, await this.tiene(actor));
  }

  @Get(':id/movimientos-contables')
  @ApiOperation({ summary: 'Asiento registrado de la factura en el libro contable' })
  async movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.movimientos(actor, id, await this.tiene(actor));
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la factura (documents/fournisseur/facture/…)' })
  async listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.listarDocumentos(actor, id, await this.tiene(actor));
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
    return archivoDocumento(
      await this.facturas.abrirDocumento(actor, id, nombre, await this.tiene(actor)),
      ver,
    );
  }

  @Get(':id/eventos')
  @ApiOperation({ summary: 'Eventos de la agenda de la factura' })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ) {
    return this.facturas.eventos(actor, id, consulta, await this.tiene(actor));
  }
}
