import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import type { ArchivoGenerado } from '@erp/domain/contabilidad';
import { DesprendiblesService, type EnvioDesprendible } from '@erp/domain/nomina';
import { archivoDocumento } from '../comun/archivo-documento.js';

/** Permisos del liquidador (modNomina). */
const LEER = 'nomina.liquidador.read';
const ESCRIBIR = 'nomina.liquidador.write';

/** El PDF se muestra en el navegador; el ZIP se descarga. */
const archivo = (a: ArchivoGenerado, enLinea = false) =>
  new StreamableFile(a.contenido, {
    type: a.tipo,
    length: a.contenido.length,
    disposition: `${enLinea ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
  });

/**
 * Desprendible de pago de nómina en la aplicación web (reemplaza getPdfPayroll,
 * exportDesprendibles, exportZipEmpleados, desprendibles-correo-datos y desprendible-correo-enviar
 * de custom/nomina/class/api_nomina.class.php, y la pestaña liquidador_document.php). `:id` es la
 * fila del empleado (llx_nomina_liquidador.rowid); `:idNomina`, la nómina
 * (llx_liquidaciones_totales.rowid). El PHP no pedía permisos.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/desprendibles')
@UseGuards(SesionWebGuard)
export class NominaDesprendiblesWebController {
  constructor(private readonly desprendibles: DesprendiblesService) {}

  @Get(':id/pdf')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'PDF del desprendible de un empleado (getPdfPayroll)' })
  async pdf(@Param('id', ParseIntPipe) id: number): Promise<StreamableFile> {
    return archivo(await this.desprendibles.pdf(id), true);
  }

  @Get(':id/contenido')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Lo que dice el desprendible, sin dibujar (vista previa en pantalla)' })
  contenido(@Param('id', ParseIntPipe) id: number) {
    return this.desprendibles.contenido(id);
  }

  @Get('nominas/:idNomina/zip')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'ZIP con los desprendibles de la nómina; los fallidos en NO_GENERADOS.txt',
  })
  async zipNomina(@Param('idNomina', ParseIntPipe) idNomina: number): Promise<StreamableFile> {
    return archivo(await this.desprendibles.zipNomina(idNomina));
  }

  @Post('zip')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'ZIP con los desprendibles de las filas dadas (exportZipEmpleados)' })
  @ApiBody({ schema: { example: { ids: [50, 51] } } })
  async zipEmpleados(@Body() cuerpo: { ids?: unknown }): Promise<StreamableFile> {
    return archivo(await this.desprendibles.zipEmpleados(cuerpo?.ids));
  }

  @Get('nominas/:idNomina/correo')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Remitentes, plantillas, variables y empleados con su correo (?fk_user=: uno)',
  })
  correoDatos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idNomina', ParseIntPipe) idNomina: number,
    @Query('fk_user') idUsuario?: string,
  ) {
    return this.desprendibles.correoDatos(actor, idNomina, Number(idUsuario) || 0);
  }

  @Post('nominas/:idNomina/correo')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Envía por correo el desprendible de UN empleado' })
  @ApiBody({
    schema: {
      example: {
        fk_user: 3,
        fromtype: 'company',
        sendto: '',
        sendtocc: '',
        subject: 'Desprendible de pago __NOMINA_REF__',
        message: '<p>Hola __EMPLEADO_NOMBRE__</p>',
      },
    },
  })
  enviarCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idNomina', ParseIntPipe) idNomina: number,
    @Body() cuerpo: EnvioDesprendible,
  ) {
    return this.desprendibles.enviarCorreo(actor, idNomina, cuerpo ?? {});
  }

  @Get(':id/documentos')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Documentos de la fila (documents/nomina/liquidador/<ref>)' })
  listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.desprendibles.listarDocumentos(actor, id);
  }

  @Get(':id/documentos/:nombre')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Descargar un documento (?ver=1: vista previa de imágenes, PDF y texto)',
  })
  async descargarDocumento(
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.desprendibles.abrirDocumento(id, nombre), ver);
  }
}
