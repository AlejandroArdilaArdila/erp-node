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
import { CierreFiscalService, NotaContablePdfService } from '@erp/domain/contabilidad';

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
  constructor(
    private readonly cierre: CierreFiscalService,
    private readonly pdfs: NotaContablePdfService,
  ) {}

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

  @Get(':id/pdf')
  @ApiOperation({
    summary:
      'PDF del cierre fiscal (la nota de cierre) (el de integros): ?papel=LETTER|LEGAL&copias=1|2&cuenta=1|0&detalle=0|1',
  })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  async pdf(
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: Record<string, string>,
  ): Promise<StreamableFile> {
    const r = await this.pdfs.pdf(id, consulta, true);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }
}
