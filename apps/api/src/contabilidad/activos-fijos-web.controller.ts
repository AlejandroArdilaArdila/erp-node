import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { ActivosFijosService } from '@erp/domain/contabilidad';

/**
 * Activos fijos en la aplicación web (activosfijos_list.php y api_activosfijos de integros):
 * lista, ficha con su cronograma de depreciación y crear o editar (el cronograma se calcula al
 * guardar). Lectura con integros.activosfijos.read y escritura con integros.activosfijos.write
 * (los permisos «Ver» y «Crear/Actualizar Activos Fijos»; la API de integros no los revisaba).
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/activos-fijos')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.activosfijos.read')
export class ActivosFijosWebController {
  constructor(private readonly activos: ActivosFijosService) {}

  @Get()
  @ApiOperation({ summary: 'Activos fijos con su depreciación contabilizada' })
  lista(@UsuarioActual() a: UsuarioAutenticado) {
    return this.activos.lista(a);
  }

  @Get('catalogos')
  @ApiOperation({ summary: 'Responsables, centros de costo, cuentas y registros enlazables' })
  catalogos() {
    return this.activos.catalogos();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Activo con su cronograma de depreciación' })
  @ApiResponse({ status: 404, description: '{ error } activo de otra entidad o inexistente' })
  ficha(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.activos.ficha(a, id);
  }

  @Post()
  @PermisoWeb('integros.activosfijos.write')
  @ApiOperation({ summary: 'Crear el activo (referencia con la máscara) y su cronograma' })
  @ApiResponse({ status: 400, description: '{ error } datos, cuentas o registros inválidos' })
  @ApiResponse({ status: 409, description: '{ error } sin máscara de numeración' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.activos.crear(a, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('integros.activosfijos.write')
  @ApiOperation({
    summary: 'Editar el activo; el cronograma se recalcula si cambió lo que lo define',
  })
  @ApiResponse({ status: 409, description: '{ error } depreciación ya contabilizada' })
  actualizar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.activos.actualizar(a, id, cuerpo);
  }
}
