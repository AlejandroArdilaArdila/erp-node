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
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  AperturasWebService,
  CierreCajaPdfService,
  CuadreCajaService,
  type FiltrosInformeCierres,
  type PdfCierre,
} from '@erp/domain/pos';

/*
 * Aperturas y cierres de caja del POS (integrospos/backend/cierres/cierres.php y getCierres de
 * CierresApi), con el permiso de integrospos «Aperturas/cierres» (aperturas.read). La API de
 * integros solo exigía una DOLAPIKEY.
 *
 * El cuadre de caja (guardarCuadre, cerrarCuadre, abrirCuadre, getLogCuadre y
 * getFacturasPostCuadre): guardar y cerrar piden «Crear cierres» (cierre.write) y reabrir
 * «Reabrir cuadre de caja» (reabrirCuadre.write), como integros.
 *
 * Los PDF del cierre (downloadPdfFilaDB y downloadPdfFilaAgrupadoDB): por sesión y por cajero y
 * día, con el permiso de la lista. El informe de cierres del rango (downloadPdf) va por POST
 * porque lleva las sesiones de la lista filtrada.
 */
@ApiTags('Web: punto de venta')
@Controller('web/pos/aperturas')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrospos.aperturas.read')
export class AperturasWebController {
  constructor(
    private readonly aperturas: AperturasWebService,
    private readonly cuadres: CuadreCajaService,
    private readonly pdfs: CierreCajaPdfService,
  ) {}

  private static archivo(r: PdfCierre): StreamableFile {
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get()
  @ApiOperation({ summary: 'Cajas por cajero y día, y sus sesiones, en el rango de fechas' })
  @ApiQuery({ name: 'desde', required: false, example: '2026-12-01' })
  @ApiQuery({ name: 'hasta', required: false, example: '2026-12-07' })
  @ApiResponse({ status: 400, description: '{ error } fechas inválidas o rango de más de un año' })
  lista(@Query('desde') desde?: string, @Query('hasta') hasta?: string) {
    return this.aperturas.lista(desde, hasta);
  }

  @Get('pdf-dia')
  @ApiOperation({ summary: 'PDF de las sesiones de un cajero en un día (agrupado o detallado)' })
  @ApiQuery({ name: 'usuario', example: 3 })
  @ApiQuery({ name: 'dia', example: '2026-12-02' })
  @ApiQuery({ name: 'modo', required: false, enum: ['agrupado', 'detallado'] })
  @ApiResponse({ status: 400, description: '{ error } cajero o día inválidos' })
  @ApiResponse({ status: 404, description: '{ error } sin sesiones ese día' })
  async pdfDia(
    @Query('usuario') usuario?: string,
    @Query('dia') dia?: string,
    @Query('modo') modo?: string,
  ): Promise<StreamableFile> {
    const id = usuario && /^\d+$/.test(usuario) ? Number(usuario) : 0;
    return AperturasWebController.archivo(await this.pdfs.dia(id, dia ?? '', modo));
  }

  @Post('pdf-rango')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Informe de cierres del rango (comprimido o detallado) con el resumen general',
    description:
      'Cuerpo: { desde, hasta, modo?: "comprimido" | "detallado", ids?: number[] }. Sin ids, todas las sesiones del rango.',
  })
  @ApiResponse({ status: 400, description: '{ error } fechas, modo o sesiones inválidos' })
  @ApiResponse({ status: 404, description: '{ error } sin cierres en el rango' })
  async pdfRango(@Body() filtros: FiltrosInformeCierres): Promise<StreamableFile> {
    return AperturasWebController.archivo(await this.pdfs.rango(filtros ?? {}));
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'PDF del cierre de la sesión' })
  @ApiResponse({ status: 404, description: '{ error } sesión inexistente' })
  async pdf(@Param('id', ParseIntPipe) id: number): Promise<StreamableFile> {
    return AperturasWebController.archivo(await this.pdfs.sesion(id));
  }

  @Get(':id/informe')
  @ApiOperation({ summary: 'Informe de cierre de la sesión de caja' })
  @ApiResponse({ status: 404, description: '{ error } apertura inexistente' })
  informe(@Param('id', ParseIntPipe) id: number) {
    return this.aperturas.informe(id);
  }

  @Get('cuadre/medios')
  @ApiOperation({ summary: 'Cuentas que pueden ir en el cuadre (la de caja primero)' })
  medios() {
    return this.cuadres.medios();
  }

  @Get(':id/cuadre')
  @ApiOperation({ summary: 'Cuadre de caja de la sesión' })
  @ApiResponse({ status: 404, description: '{ error } sesión inexistente' })
  cuadre(@Param('id', ParseIntPipe) id: number) {
    return this.cuadres.cuadre(id);
  }

  @Put(':id/cuadre')
  @PermisoWeb('integrospos.cierre.write')
  @ApiOperation({ summary: 'Guardar el cuadre: { cuadre: [{ id, valor }] }' })
  @ApiResponse({ status: 400, description: '{ error } medio o valor inválido' })
  @ApiResponse({ status: 409, description: '{ error } caja abierta o cuadre cerrado' })
  guardarCuadre(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuadres.guardar(a, id, cuerpo);
  }

  @Post(':id/cuadre/cerrar')
  @HttpCode(200)
  @PermisoWeb('integrospos.cierre.write')
  @ApiOperation({
    summary: 'Cerrar el cuadre (con { cuadre } lo guarda antes, en la misma operación)',
  })
  @ApiResponse({ status: 409, description: '{ error } caja abierta o cuadre ya cerrado' })
  cerrarCuadre(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuadres.cerrar(a, id, cuerpo);
  }

  @Post(':id/cuadre/abrir')
  @HttpCode(200)
  @PermisoWeb('integrospos.reabrirCuadre.write')
  @ApiOperation({ summary: 'Reabrir un cuadre cerrado' })
  @ApiResponse({ status: 409, description: '{ error } el cuadre ya está abierto' })
  abrirCuadre(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cuadres.abrir(a, id);
  }

  @Get(':id/cuadre/historial')
  @ApiOperation({ summary: 'Historial del cuadre (quién, cuándo, antes y después)' })
  historialCuadre(@Param('id', ParseIntPipe) id: number) {
    return this.cuadres.historial(id);
  }

  @Get(':id/cuadre/facturas-posteriores')
  @ApiOperation({
    summary: 'Facturas sincronizadas después del cierre o del último registro del cuadre',
  })
  @ApiResponse({ status: 404, description: '{ error } sesión inexistente' })
  facturasPosteriores(@Param('id', ParseIntPipe) id: number) {
    return this.cuadres.facturasPosteriores(id);
  }
}
