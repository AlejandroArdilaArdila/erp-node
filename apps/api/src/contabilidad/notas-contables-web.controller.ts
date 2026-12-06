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
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { NotasContablesService } from '@erp/domain/contabilidad';

/**
 * Notas contables en la aplicación web (reemplaza notasContables_form.php y las acciones de la
 * API de integros). Permiso integros.notas.write (integros no lo revisaba en la API).
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/notas')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.notas.write')
export class NotasContablesWebController {
  constructor(private readonly notas: NotasContablesService) {}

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
}
