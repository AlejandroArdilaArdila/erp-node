import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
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
import { InformacionTributariaService, type PantallaTributaria } from '@erp/domain/contabilidad';

const SECCIONES = ['uvt', 'smmlv', 'ciiu', 'ica', 'retenciones', 'reteica'] as const;
type Seccion = (typeof SECCIONES)[number];

function seccion(s: string): Seccion {
  if (!(SECCIONES as readonly string[]).includes(s)) {
    throw new NotFoundException({ error: 'Sección inexistente.' });
  }
  return s as Seccion;
}

/**
 * Información tributaria en la aplicación web (reemplaza integros_global_conf_tributaria.php y la API
 * conftributaria): periodicidad, UVT, SMMLV, actividades CIIU e ICA, conceptos de retención y
 * ReteICA por ciudad. Permiso integros.configuracion.write (el del menú de integros). Cada
 * escritura devuelve la pantalla completa.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/tributaria')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.configuracion.write')
export class InformacionTributariaWebController {
  constructor(private readonly tributaria: InformacionTributariaService) {}

  private guardar(s: Seccion, a: UsuarioAutenticado, id: number | null, cuerpo: unknown) {
    switch (s) {
      case 'uvt':
        return this.tributaria.guardarUvt(a, id, cuerpo);
      case 'smmlv':
        return this.tributaria.guardarSmmlv(a, id, cuerpo);
      case 'ciiu':
        return this.tributaria.guardarCiiu(a, id, cuerpo);
      case 'ica':
        return this.tributaria.guardarIca(a, id, cuerpo);
      case 'retenciones':
        return this.tributaria.guardarRetencion(a, id, cuerpo);
      case 'reteica':
        return this.tributaria.guardarReteica(a, id, cuerpo);
    }
  }

  @Get()
  @ApiOperation({ summary: 'Toda la información tributaria' })
  pantalla(): Promise<PantallaTributaria> {
    return this.tributaria.pantalla();
  }

  @Get('cuentas')
  @ApiOperation({ summary: 'Cuentas del PUC activas por código o nombre (2+ caracteres)' })
  cuentas(@Query('q') q: string | undefined) {
    return this.tributaria.buscarCuentas(q);
  }

  @Get('ciudades')
  @ApiOperation({ summary: 'Ciudades (facturación electrónica) por nombre (2+ caracteres)' })
  ciudades(@Query('q') q: string | undefined) {
    return this.tributaria.buscarCiudades(q);
  }

  @Put('periodicidad')
  @ApiOperation({
    summary: 'Periodicidad de IVA (1 bimestral, 2 cuatrimestral) e ICA (1 bimestral, 2 anual)',
  })
  @ApiResponse({ status: 400, description: '{ error } valor inválido' })
  periodicidad(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tributaria.guardarPeriodicidad(a, cuerpo);
  }

  @Post(':seccion')
  @ApiOperation({ summary: 'Crear un registro de la sección' })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  @ApiResponse({ status: 409, description: '{ error } repetido' })
  crear(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('seccion') s: string,
    @Body() cuerpo: unknown,
  ): Promise<PantallaTributaria> {
    return this.guardar(seccion(s), a, null, cuerpo);
  }

  @Put(':seccion/:id')
  @ApiOperation({ summary: 'Editar un registro de la sección' })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  editar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('seccion') s: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<PantallaTributaria> {
    return this.guardar(seccion(s), a, id, cuerpo);
  }

  @Delete(':seccion/:id')
  @ApiOperation({ summary: 'Eliminar un registro de la sección (si no está en uso)' })
  @ApiResponse({ status: 409, description: '{ error } en uso' })
  borrar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('seccion') s: string,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<PantallaTributaria> {
    const t = this.tributaria;
    switch (seccion(s)) {
      case 'uvt':
        return t.borrarUvt(a, id);
      case 'smmlv':
        return t.borrarSmmlv(a, id);
      case 'ciiu':
        return t.borrarCiiu(a, id);
      case 'ica':
        return t.borrarIca(a, id);
      case 'retenciones':
        return t.borrarRetencion(a, id);
      case 'reteica':
        return t.borrarReteica(a, id);
    }
  }
}
