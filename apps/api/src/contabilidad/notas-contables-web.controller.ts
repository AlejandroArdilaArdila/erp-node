import {
  Body,
  Controller,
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
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { NotasContablesService, NotaContablePdfService } from '@erp/domain/contabilidad';

/**
 * Notas contables en la aplicación web (reemplaza notasContables_form.php y las acciones de la
 * API de integros). Permiso integros.notas.write (integros no lo revisaba en la API).
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/notas')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.notas.write')
export class NotasContablesWebController {
  constructor(
    private readonly notas: NotasContablesService,
    private readonly pdfs: NotaContablePdfService,
  ) {}

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Notas (paginadas, filtradas y ordenadas)' })
  @ApiResponse({ status: 400, description: '{ error } consulta inválida' })
  consulta(@Body() cuerpo: unknown) {
    return this.notas.consultar(cuerpo);
  }

  @Get('catalogos')
  @ApiOperation({ summary: 'Centros de costos y nombre de la empresa' })
  catalogos() {
    return this.notas.catalogos();
  }

  @Get('cuentas')
  @ApiOperation({ summary: 'Cuentas auxiliares activas por código o nombre (2+ caracteres)' })
  cuentas(@Query('q') q: string | undefined) {
    return this.notas.buscarCuentas(q);
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Terceros y empleados por nombre o documento (2+ caracteres)' })
  terceros(@Query('q') q: string | undefined) {
    return this.notas.buscarTerceros(q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Nota con sus movimientos y totales' })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  ficha(@Param('id', ParseIntPipe) id: number) {
    return this.notas.ficha(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crear un borrador' })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  @ApiResponse({ status: 409, description: '{ error } periodo cerrado' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.notas.guardar(a, null, cuerpo);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Guardar un borrador' })
  @ApiResponse({ status: 409, description: '{ error } no está en borrador' })
  guardar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.notas.guardar(a, id, cuerpo);
  }

  @Post(':id/validar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Validar: referencia definitiva y asiento contable' })
  @ApiResponse({ status: 409, description: '{ error } descuadrada, periodo cerrado o ya validada' })
  validar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.notas.validarNota(a, id);
  }

  @Post(':id/modificar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Volver a borrador una nota validada (borra su asiento)' })
  modificar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.notas.modificar(a, id);
  }

  @Post(':id/anular')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anular (asiento contrario si el mes está cerrado)' })
  anular(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.notas.anular(a, id);
  }

  @Post(':id/clonar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clonar como borrador nuevo' })
  clonar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.notas.clonar(a, id);
  }

  @Get(':id/pdf')
  @ApiOperation({
    summary:
      'PDF de la nota contable (el de integros): ?papel=LETTER|LEGAL&copias=1|2&cuenta=1|0&detalle=0|1',
  })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  async pdf(
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: Record<string, string>,
  ): Promise<StreamableFile> {
    const r = await this.pdfs.pdf(id, consulta);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }
}
