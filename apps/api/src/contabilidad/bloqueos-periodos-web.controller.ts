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
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  BloqueosPeriodosService,
  type CierreAutomatico,
  type EntradaHistorial,
  type ExcepcionNaturaleza,
  type PantallaBloqueos,
  type ReglasCierre,
} from '@erp/domain/contabilidad';

const LEER = 'integros.bloqueoperiodos.leer';
const BLOQUEAR = 'integros.bloqueoperiodos.bloquear';

/**
 * Bloqueos de periodos contables en la aplicación web (reemplaza
 * custom/integros/src/configuracion/bloqueos_conf.php y su API bloqueosconf). Ver: permiso
 * integros.bloqueoperiodos.leer; cambiar la configuración: integros.bloqueoperiodos.bloquear.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/bloqueos')
@UseGuards(SesionWebGuard)
@PermisoWeb(LEER)
export class BloqueosPeriodosWebController {
  constructor(private readonly bloqueos: BloqueosPeriodosService) {}

  @Get()
  @ApiOperation({
    summary:
      'Periodos bloqueados, protección del libro, cierre automático, reglas, excepciones y usuarios',
  })
  pantalla(): Promise<PantallaBloqueos> {
    return this.bloqueos.pantalla();
  }

  @Get(':id/historial')
  @ApiOperation({ summary: 'Bitácora de un bloqueo' })
  @ApiResponse({ status: 404, description: '{ error } el bloqueo no existe' })
  historial(@Param('id', ParseIntPipe) id: number): Promise<EntradaHistorial[]> {
    return this.bloqueos.historial(id);
  }

  @Put('cierre-automatico')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Cierre automático del mes anterior: día, aviso y a quién avisar' })
  @ApiBody({ schema: { example: { activo: true, dia: 8, diasAviso: 3, usuarios: [1, 5] } } })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  cierreAutomatico(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<CierreAutomatico> {
    return this.bloqueos.guardarCierreAutomatico(actor, cuerpo);
  }

  @Put('reglas')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Reglas del cierre; los cambios quedan en la bitácora' })
  @ApiBody({
    schema: {
      example: {
        sinContabilizar: 'rechazar',
        maxHorasReapertura: 5,
        volteadas: 'avisar',
        cuentasTercero: '13,22,23,2805',
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  reglas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ReglasCierre> {
    return this.bloqueos.guardarReglas(actor, cuerpo);
  }

  @Post('excepciones')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Nueva cuenta con saldo contrario permitido' })
  @ApiBody({
    schema: { example: { prefijo: '1592', naturaleza: 'credito', descripcion: 'Depreciación' } },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido o prefijo repetido' })
  crearExcepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ExcepcionNaturaleza[]> {
    return this.bloqueos.guardarExcepcion(actor, null, cuerpo);
  }

  @Put('excepciones/:id')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Editar una cuenta con saldo contrario permitido' })
  @ApiResponse({ status: 404, description: '{ error } la excepción no existe' })
  editarExcepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ExcepcionNaturaleza[]> {
    return this.bloqueos.guardarExcepcion(actor, id, cuerpo);
  }

  @Delete('excepciones/:id')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Eliminar una cuenta con saldo contrario permitido' })
  @ApiResponse({ status: 404, description: '{ error } la excepción no existe' })
  eliminarExcepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ExcepcionNaturaleza[]> {
    return this.bloqueos.eliminarExcepcion(actor, id);
  }
}
