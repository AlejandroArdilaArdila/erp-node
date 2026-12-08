import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { NominaValoresAnualesService } from '@erp/domain/nomina';

/**
 * Valores anuales de nómina en la aplicación web: el diccionario "Nomina Año Fiscal"
 * (llx_c_nomina_configuracion) de admin/dict.php. Solo administradores, como dict.php (lo revisa el
 * servicio). Cada operación devuelve la lista actualizada.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/valores-anuales')
@UseGuards(SesionWebGuard)
export class NominaValoresAnualesWebController {
  constructor(private readonly valores: NominaValoresAnualesService) {}

  @Get()
  @ApiOperation({ summary: 'Valores de cada año fiscal (por año)' })
  @ApiResponse({ status: 403, description: '{ error } no es administrador' })
  listar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.valores.listar(actor);
  }

  @Post()
  @ApiOperation({ summary: 'Crear los valores de un año (activo)' })
  @ApiBody({
    schema: {
      example: {
        anio: 2027,
        salarioMinimo: '1500000',
        auxilioTransporte: '210000',
        uvt: '52000',
        uvtRetencion: '95',
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  @ApiResponse({ status: 409, description: '{ error } el año ya existe' })
  crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.valores.crear(actor, cuerpo);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Modificar los valores de un año' })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  modificar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.valores.modificar(actor, id, cuerpo);
  }

  @Put(':id/activo')
  @ApiOperation({ summary: 'Activar o desactivar un año' })
  @ApiBody({ schema: { example: { activo: false } } })
  activo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: { activo?: unknown } | undefined,
  ) {
    return this.valores.cambiarActivo(actor, id, cuerpo?.activo);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar los valores de un año' })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.valores.eliminar(actor, id);
  }
}
