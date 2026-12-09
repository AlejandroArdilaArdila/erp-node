import { Controller, Get, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PermisoWeb, SesionWebGuard } from '@erp/domain/auth';
import { NominaElectronicaService } from '@erp/domain/nomina';

const LEER = 'nomina.liquidador.read';

/**
 * Nómina electrónica en la aplicación web: vista previa del mes y XML sin firmar de cada empleado
 * (reemplaza Liquidador::getPreXml de custom/nomina). Firmar y enviar a la DIAN no está aquí.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/electronica')
@UseGuards(SesionWebGuard)
export class NominaElectronicaWebController {
  constructor(private readonly electronica: NominaElectronicaService) {}

  @Get('previa')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Documentos del mes, uno por empleado con nóminas validadas: conceptos, totales y avisos que impiden enviarlo',
  })
  @ApiResponse({ status: 400, description: '{ error: "Indica el año y el mes." }' })
  previa(@Query('anio') anio?: string, @Query('mes') mes?: string) {
    return this.electronica.previa(anio, mes);
  }

  @Get('xml')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'XML NominaIndividual sin firmar de un empleado en el mes' })
  @ApiResponse({
    status: 404,
    description:
      '{ error: "El empleado no tiene nómina validada ni pagos por egreso en ese mes." }',
  })
  async xml(
    @Query('anio') anio?: string,
    @Query('mes') mes?: string,
    @Query('usuario') usuario?: string,
  ) {
    const a = await this.electronica.xml(anio, mes, usuario);
    return new StreamableFile(Buffer.from(a.contenido, 'utf8'), {
      type: 'application/xml; charset=utf-8',
      disposition: `attachment; filename="${a.nombre}"`,
    });
  }
}
