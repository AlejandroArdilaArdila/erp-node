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
import { CierreFiscalService } from '@erp/domain/contabilidad';

/**
 * Cierre fiscal en la aplicación web (reemplaza cierreFiscal.php y api_cierrefiscal de integros).
 * Lectura con integros.contabilidad.read; generar, anular y las cuentas con
 * integros.cierreFiscal.write (integros no revisaba permisos en su API).
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/cierre-fiscal')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.contabilidad.read')
export class CierreFiscalWebController {
  constructor(private readonly cierre: CierreFiscalService) {}

  @Get()
  @ApiOperation({ summary: 'Cuentas de resultado, periodo sugerido e historial' })
  inicio(@UsuarioActual() a: UsuarioAutenticado) {
    return this.cierre.inicio(a);
  }

  @Get('cuentas')
  @ApiOperation({ summary: 'Cuentas auxiliares activas por código o nombre (2+ caracteres)' })
  cuentas(@Query('q') q: string | undefined) {
    return this.cierre.buscarCuentas(q);
  }

  @Get('historial')
  @ApiOperation({ summary: 'Notas de cierre fiscal' })
  historial(@UsuarioActual() a: UsuarioAutenticado) {
    return this.cierre.historial(a);
  }

  @Post('vista-previa')
  @HttpCode(200)
  @ApiOperation({ summary: 'Saldos de las clases 4 a 7 por cuenta y tercero y la nota resultante' })
  @ApiResponse({ status: 400, description: '{ error } rango inválido' })
  vistaPrevia(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cierre.vistaPrevia(a, cuerpo);
  }

  @Put('cuentas')
  @PermisoWeb('integros.cierreFiscal.write')
  @ApiOperation({ summary: 'Guardar las cuentas de utilidad y pérdida del ejercicio' })
  @ApiResponse({ status: 400, description: '{ error } cuenta inválida' })
  guardarCuentas(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cierre.guardarCuentas(a, cuerpo);
  }

  @Post()
  @PermisoWeb('integros.cierreFiscal.write')
  @ApiOperation({ summary: 'Generar y validar la nota de cierre con su asiento' })
  @ApiResponse({
    status: 409,
    description: '{ error } cierre cruzado, meses abiertos, periodo 13…',
  })
  generar(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cierre.generar(a, cuerpo);
  }

  @Post(':id/anular')
  @HttpCode(200)
  @PermisoWeb('integros.cierreFiscal.write')
  @ApiOperation({ summary: 'Anular una nota de cierre (borra su asiento)' })
  @ApiResponse({ status: 409, description: '{ error } periodo 13 cerrado' })
  anular(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cierre.anular(a, id);
  }
}
