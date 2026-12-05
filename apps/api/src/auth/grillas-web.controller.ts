import { Body, Controller, Delete, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ConfigGrillasService,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
  type VistaConfigGrilla,
} from '@erp/domain/auth';

const EJEMPLO = {
  columnas: [
    { campo: 'documento', visible: true, ancho: 140, fijar: 'izquierda' },
    { campo: 'nombre', visible: true, ancho: 260, fijar: null },
    { campo: 'estado', visible: true, ancho: null, fijar: 'derecha' },
  ],
  tamanoPagina: 50,
};

/**
 * Configuración de las grillas de la aplicación web (columnas, orden, ancho, fijas, tamaño de
 * página): la propia de cada usuario y la predeterminada que define un administrador.
 */
@ApiTags('Web: grillas')
@Controller('web/grillas/:clave')
@UseGuards(SesionWebGuard)
export class GrillasWebController {
  constructor(private readonly grillas: ConfigGrillasService) {}

  @Get()
  @ApiOperation({ summary: 'Configuración predeterminada y la del usuario' })
  leer(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('clave') clave: string,
  ): Promise<VistaConfigGrilla> {
    return this.grillas.leer(actor, clave);
  }

  @Put('usuario')
  @ApiOperation({ summary: 'Guardar mi configuración' })
  @ApiBody({ schema: { example: EJEMPLO } })
  guardarUsuario(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('clave') clave: string,
    @Body() cuerpo: unknown,
  ): Promise<VistaConfigGrilla> {
    return this.grillas.guardarUsuario(actor, clave, cuerpo);
  }

  @Delete('usuario')
  @ApiOperation({ summary: 'Restablecer: volver a la predeterminada' })
  borrarUsuario(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('clave') clave: string,
  ): Promise<VistaConfigGrilla> {
    return this.grillas.borrarUsuario(actor, clave);
  }

  @Put('predeterminada')
  @ApiOperation({ summary: 'Guardar la predeterminada para todos (solo administradores)' })
  @ApiBody({ schema: { example: EJEMPLO } })
  guardarPredeterminada(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('clave') clave: string,
    @Body() cuerpo: unknown,
  ): Promise<VistaConfigGrilla> {
    return this.grillas.guardarPredeterminada(actor, clave, cuerpo);
  }

  @Delete('predeterminada')
  @ApiOperation({ summary: 'Quitar la predeterminada (solo administradores)' })
  borrarPredeterminada(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('clave') clave: string,
  ): Promise<VistaConfigGrilla> {
    return this.grillas.borrarPredeterminada(actor, clave);
  }
}
