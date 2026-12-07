import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { ActivosRegistrosService } from '@erp/domain/contabilidad';

/*
 * Inmuebles, vehículos y pólizas de los activos fijos (listInmuebles.js, listVehiculos.js y
 * listPolizas.js de integros). Cada uno con sus permisos de integros («Ver …» y «Crear/Actualizar
 * …»: activosfijosinmuebles, activosfijosvehiculos y polizas); la API de integros no los revisaba.
 */

@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/activos-inmuebles')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.activosfijosinmuebles.read')
export class InmueblesWebController {
  constructor(private readonly registros: ActivosRegistrosService) {}

  @Get()
  @ApiOperation({ summary: 'Inmuebles con cuántos activos fijos los usan' })
  lista(@UsuarioActual() a: UsuarioAutenticado) {
    return this.registros.lista(a, 'inmuebles');
  }

  @Get(':id')
  @ApiOperation({ summary: 'Inmueble con los activos fijos asociados' })
  @ApiResponse({ status: 404, description: '{ error } de otra entidad o inexistente' })
  ficha(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.registros.ficha(a, 'inmuebles', id);
  }

  @Post()
  @PermisoWeb('integros.activosfijosinmuebles.write')
  @ApiOperation({ summary: 'Crear el inmueble' })
  @ApiResponse({ status: 409, description: '{ error } referencia repetida' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.registros.crear(a, 'inmuebles', cuerpo);
  }

  @Put(':id')
  @PermisoWeb('integros.activosfijosinmuebles.write')
  @ApiOperation({ summary: 'Editar el inmueble' })
  actualizar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.registros.actualizar(a, 'inmuebles', id, cuerpo);
  }
}

@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/activos-vehiculos')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.activosfijosvehiculos.read')
export class VehiculosWebController {
  constructor(private readonly registros: ActivosRegistrosService) {}

  @Get()
  @ApiOperation({ summary: 'Vehículos con cuántos activos fijos los usan' })
  lista(@UsuarioActual() a: UsuarioAutenticado) {
    return this.registros.lista(a, 'vehiculos');
  }

  @Get(':id')
  @ApiOperation({ summary: 'Vehículo con los activos fijos asociados' })
  @ApiResponse({ status: 404, description: '{ error } de otra entidad o inexistente' })
  ficha(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.registros.ficha(a, 'vehiculos', id);
  }

  @Post()
  @PermisoWeb('integros.activosfijosvehiculos.write')
  @ApiOperation({ summary: 'Crear el vehículo' })
  @ApiResponse({ status: 409, description: '{ error } placa repetida' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.registros.crear(a, 'vehiculos', cuerpo);
  }

  @Put(':id')
  @PermisoWeb('integros.activosfijosvehiculos.write')
  @ApiOperation({ summary: 'Editar el vehículo' })
  actualizar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.registros.actualizar(a, 'vehiculos', id, cuerpo);
  }
}

@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/activos-polizas')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.polizas.read')
export class PolizasWebController {
  constructor(private readonly registros: ActivosRegistrosService) {}

  @Get()
  @ApiOperation({ summary: 'Pólizas con su vigencia y cuántos activos fijos las usan' })
  lista(@UsuarioActual() a: UsuarioAutenticado) {
    return this.registros.lista(a, 'polizas');
  }

  @Get(':id')
  @ApiOperation({ summary: 'Póliza con los activos fijos asociados' })
  @ApiResponse({ status: 404, description: '{ error } de otra entidad o inexistente' })
  ficha(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.registros.ficha(a, 'polizas', id);
  }

  @Post()
  @PermisoWeb('integros.polizas.write')
  @ApiOperation({ summary: 'Crear la póliza' })
  @ApiResponse({ status: 409, description: '{ error } póliza repetida en la aseguradora' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.registros.crear(a, 'polizas', cuerpo);
  }

  @Put(':id')
  @PermisoWeb('integros.polizas.write')
  @ApiOperation({ summary: 'Editar la póliza' })
  actualizar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.registros.actualizar(a, 'polizas', id, cuerpo);
  }
}
