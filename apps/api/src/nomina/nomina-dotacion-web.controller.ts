import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { DotacionService } from '@erp/domain/nomina';

/** Ficha de dotación del empleado: quien edita el Perfil de Nómina (_editorPerfil), o admin. */
const PERFIL = 'nomina.liquidador.write';

/**
 * Configuración de la dotación y ficha del empleado en la aplicación web (reemplaza la mitad de
 * configuración de custom/nomina/class/api_dotacion.class.php). La configuración (general,
 * emisores, elementos y grupos por cargo) es solo de administradores: lo revisa el servicio y
 * responde 403. Requiere las tablas llx_nomina_dotacion_* (las crea Dolibarr al actualizar el
 * módulo); sin ellas, 503.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/dotacion')
@UseGuards(SesionWebGuard)
export class NominaDotacionWebController {
  constructor(private readonly dotacion: DotacionService) {}

  @Get('config')
  @ApiOperation({ summary: 'Configuración general, catálogos y listas (solo administradores)' })
  @ApiResponse({ status: 403, description: '{ error } no es administrador' })
  @ApiResponse({ status: 503, description: '{ error } falta actualizar el módulo en Dolibarr' })
  config(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.dotacion.config(actor);
  }

  @Post('config/guardar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Guardar la configuración general (todo o nada)' })
  @ApiBody({ schema: { example: { activa: 1, forma: 'FISICA', tope_smmlv: 2, meses_minimos: 3 } } })
  guardarConfig(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.guardarConfig(actor, cuerpo);
  }

  @Get('emisores')
  @ApiOperation({ summary: 'Emisores de vales y tarjetas' })
  emisores(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.dotacion.emisores(actor);
  }

  @Post('emisores/guardar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crear o actualizar un emisor (rowid para editar)' })
  @ApiBody({ schema: { example: { label: 'Almacén Éxito', tipo: 'VALE', fk_soc: 25 } } })
  guardarEmisor(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.guardarEmisor(actor, cuerpo);
  }

  @Post('emisores/eliminar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Desactivar un emisor' })
  @ApiBody({ schema: { example: { rowid: 2 } } })
  eliminarEmisor(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.eliminarEmisor(actor, cuerpo);
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Buscar terceros para el emisor (nombre o NIT)' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({
    name: 'id',
    required: false,
    description: 'Tercero que debe venir aunque no coincida',
  })
  terceros(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q: unknown,
    @Query('id') idTercero: unknown,
  ) {
    return this.dotacion.terceros(actor, q, idTercero);
  }

  @Get('productos')
  @ApiOperation({ summary: 'Buscar productos almacenables del inventario para los elementos' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'ids', required: false, description: 'Ids separados por coma que deben venir' })
  productos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q: unknown,
    @Query('ids') ids: unknown,
  ) {
    return this.dotacion.productos(actor, q, ids);
  }

  @Get('elementos')
  @ApiOperation({ summary: 'Elementos de dotación con sus productos por talla' })
  elementos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.dotacion.elementos(actor);
  }

  @Post('elementos/guardar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crear o actualizar un elemento y sus productos (una transacción)' })
  @ApiBody({ schema: { example: { label: 'Camisa', tipo: 'PRENDA', tipo_medida: 'CAMISA' } } })
  guardarElemento(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.guardarElemento(actor, cuerpo);
  }

  @Post('elementos/eliminar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Desactivar un elemento que no esté en un grupo activo' })
  @ApiBody({ schema: { example: { rowid: 4 } } })
  eliminarElemento(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.eliminarElemento(actor, cuerpo);
  }

  @Get('grupos')
  @ApiOperation({ summary: 'Grupos por cargo con sus elementos y los cargos sin grupo' })
  grupos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.dotacion.listaGrupos(actor);
  }

  @Post('grupos/guardar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crear o actualizar un grupo, sus cargos y elementos' })
  @ApiBody({
    schema: {
      example: {
        label: 'Operativos',
        cargos: ['Auxiliar de bodega'],
        elementos: [{ fk_elemento: 4, cantidad: 3 }],
      },
    },
  })
  guardarGrupo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.guardarGrupo(actor, cuerpo);
  }

  @Post('grupos/copiar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Copiar un grupo con otro nombre (sin cargos)' })
  @ApiBody({ schema: { example: { rowid: 1, label: 'Operativos noche' } } })
  copiarGrupo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.copiarGrupo(actor, cuerpo);
  }

  @Post('grupos/eliminar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Desactivar un grupo' })
  @ApiBody({ schema: { example: { rowid: 1 } } })
  eliminarGrupo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.eliminarGrupo(actor, cuerpo);
  }

  @Get('empleado/:idUsuario')
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Ficha de dotación del empleado: derecho, grupo, forma y tallas' })
  @ApiResponse({ status: 404, description: '{ error } empleado de otra entidad o inexistente' })
  empleado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.dotacion.empleado(actor, idUsuario);
  }

  @Post('empleado/guardar')
  @HttpCode(200)
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Guardar grupo, forma, decisión manual y tallas del empleado' })
  @ApiBody({
    schema: { example: { fk_user: 3, aplica: 'AUTO', medidas: { CAMISA: 'M', CALZADO: '40' } } },
  })
  guardarEmpleado(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.dotacion.guardarEmpleado(actor, cuerpo);
  }
}
