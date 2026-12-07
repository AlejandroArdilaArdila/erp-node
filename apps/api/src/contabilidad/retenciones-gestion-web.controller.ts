import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  RetencionesAjusteService,
  RetencionesCargueService,
  RetencionesSolicitudesService,
} from '@erp/domain/contabilidad';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';

const GESTIONAR = 'integros.retencionesrecibidas.gestionar';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Subido = { originalname: string; buffer: Buffer; size: number } | undefined;

/**
 * Retenciones que me practicaron, fase 2b de api_retencionesrecibidas de integros: ajustar la
 * diferencia de una fila con una nota contable, cargar certificados desde Excel o CSV y pedir los
 * certificados a los agentes por correo. Ver con integros.retencionesrecibidas.leer; ajustar,
 * cargar y pedir con integros.retencionesrecibidas.gestionar.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/retenciones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.retencionesrecibidas.leer')
export class RetencionesGestionWebController {
  constructor(
    private readonly ajuste: RetencionesAjusteService,
    private readonly cargue: RetencionesCargueService,
    private readonly solicitudes: RetencionesSolicitudesService,
  ) {}

  @Get('cuentas-retencion')
  @ApiOperation({ summary: 'Cuentas de retención del tipo que admiten movimientos (?tipo)' })
  cuentasRetencion(@Query() q: Record<string, string>) {
    return this.ajuste.cuentasRetencion(q);
  }

  @Get('bancos-conciliables')
  @ApiOperation({ summary: 'Cuentas bancarias conciliables con su cuenta contable' })
  bancosConciliables() {
    return this.ajuste.bancos();
  }

  @Post('ajustes')
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Ajustar la diferencia de una fila con una nota contable validada' })
  @ApiResponse({ status: 400, description: '{ error } dato inválido o cuenta no válida' })
  @ApiResponse({ status: 409, description: '{ error } periodo cerrado o numeración no soportada' })
  ajustar(@UsuarioActual() a: UsuarioAutenticado, @Body() body: unknown) {
    return this.ajuste.ajustar(a, body);
  }

  @Get('certificados-plantilla')
  @ApiOperation({ summary: 'Plantilla de Excel para cargar certificados' })
  plantilla(): StreamableFile {
    const contenido = this.cargue.plantilla();
    return new StreamableFile(contenido, {
      type: XLSX,
      disposition: 'attachment; filename="Plantilla certificados de retencion.xlsx"',
      length: contenido.length,
    });
  }

  @Post('certificados-excel')
  @PermisoWeb(GESTIONAR)
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Cargar certificados desde Excel o CSV ("archivo"; confirmar=1 guarda, si no vista previa)',
  })
  @ApiResponse({ status: 400, description: '{ error } archivo ilegible o sin encabezado' })
  cargar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Body() cuerpo: Record<string, unknown> | undefined,
    @UploadedFile() archivo: Subido,
  ) {
    const c = cuerpo?.confirmar;
    const confirmar = c === '1' || c === 'true' || c === true;
    return this.cargue.cargar(a, archivo, confirmar);
  }

  @Post('solicitudes/vista-previa')
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Agentes, correos y lo que se les pide (sin enviar nada)' })
  vistaPrevia(@UsuarioActual() a: UsuarioAutenticado, @Body() body: unknown) {
    return this.solicitudes.vistaPrevia(a, body);
  }

  @Post('solicitudes')
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Enviar la solicitud de certificados por correo a cada agente' })
  enviar(@UsuarioActual() a: UsuarioAutenticado, @Body() body: unknown) {
    return this.solicitudes.enviar(a, body);
  }

  @Get('solicitudes')
  @ApiOperation({ summary: 'Solicitudes de certificados enviadas en el año (?anio)' })
  historial(@UsuarioActual() a: UsuarioAutenticado, @Query() q: Record<string, string>) {
    return this.solicitudes.historial(a, q);
  }
}
