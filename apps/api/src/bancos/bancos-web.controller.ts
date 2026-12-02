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
import {
  BancosEdicionService,
  BancosWebService,
  type CuentaFila,
  type FichaCuenta,
} from '@erp/domain/bancos';
import { archivoDocumento } from '../comun/archivo-documento.js';

/** Bancos y cajas de la aplicación web (apps/web, ADR 0009). Solo consulta, por ahora. */
@ApiTags('Web: bancos y cajas')
@Controller('web/bancos')
@UseGuards(SesionWebGuard)
@PermisoWeb('banque.lire')
export class BancosWebController {
  constructor(
    private readonly bancos: BancosWebService,
    private readonly edicion: BancosEdicionService,
  ) {}

  // ── Crear y editar (banque.configurer) ───────────────────────────────────────────────────

  @Get('formulario/opciones')
  @PermisoWeb('banque.configurer')
  @ApiOperation({
    summary: 'Catálogos del formulario: países, monedas, diarios, etiquetas, medios DIAN',
  })
  opciones() {
    return this.edicion.opciones();
  }

  @Get('formulario/departamentos/:idPais')
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Departamentos de un país' })
  departamentos(@Param('idPais', ParseIntPipe) idPais: number) {
    return this.edicion.departamentos(idPais);
  }

  @Get('formulario/cuentas-contables')
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Cuentas activas del PUC por código o nombre (q)' })
  cuentasContables(@Query('q') q: unknown) {
    return this.edicion.cuentasContables(q);
  }

  @Post()
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Crear una cuenta bancaria o caja, con su saldo inicial' })
  @ApiBody({
    schema: {
      example: {
        ref: 'BANCO1',
        etiqueta: 'Bancolombia ahorros',
        tipo: 0,
        idPais: 70,
        cuentaContable: '11100501',
        uso: 3,
        saldoInicial: '0',
        fechaSaldo: '2026-12-01',
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } referencia o nombre repetido' })
  crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.edicion.crear(actor, cuerpo);
  }

  @Get(':id/formulario')
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Valores guardados de la cuenta con la forma del formulario' })
  formulario(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.formulario(actor, id);
  }

  @Put(':id')
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Editar la cuenta (mismos campos que crear, sin el saldo inicial)' })
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.editar(actor, id, cuerpo);
  }

  @Post(':id/habilitar')
  @HttpCode(200)
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Habilitar la cuenta' })
  habilitar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.estado(actor, id, true);
  }

  @Post(':id/deshabilitar')
  @HttpCode(200)
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Deshabilitar la cuenta (no se ofrece para nuevos pagos)' })
  deshabilitar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.estado(actor, id, false);
  }

  @Delete(':id')
  @PermisoWeb('banque.configurer')
  @ApiOperation({ summary: 'Eliminar una cuenta sin uso' })
  @ApiResponse({ status: 409, description: '{ error } la cuenta está en uso (dónde)' })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.eliminar(actor, id);
  }

  // ── Consulta (banque.lire) ───────────────────────────────────────────────────────────────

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
