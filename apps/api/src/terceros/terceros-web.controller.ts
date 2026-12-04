import { AccesoTerceroGuard, comercialDeSesion } from './acceso-tercero.guard.js';
import { archivoDocumento } from '../comun/archivo-documento.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';
import {
  AccesoTercerosService,
  type CatalogosTercero,
  type EliminableTercero,
  FichaTerceroService,
  ListadoTercerosService,
  type OpcionTercero,
  PestanasTerceroService,
  type TienePermisoTercero,
  type TerceroFila,
  type TerceroVista,
} from '@erp/domain/terceros';

/**
 * Terceros de la aplicación web (apps/web, ADR 0009). API nueva, no el contrato de apipos.
 * Permisos de Dolibarr: leer societe.lire, crear/editar/recalcular cupo societe.creer, eliminar
 * societe.supprimer.
 */
@ApiTags('Web: terceros')
@Controller('web/terceros')
@UseGuards(SesionWebGuard, AccesoTerceroGuard)
@PermisoWeb('societe.lire')
export class TercerosWebController {
  constructor(
    private readonly listado: ListadoTercerosService,
    private readonly fichas: FichaTerceroService,
    private readonly pestanas: PestanasTerceroService,
    private readonly sesiones: SesionWebService,
    private readonly acceso: AccesoTercerosService,
  ) {}

  /** Permisos de quien consulta (notas y documentos editables, agenda propia o de todos). */
  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoTercero> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de terceros paginado, filtrado y ordenado (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'nombre', descendente: false },
        filtros: [
          { campo: 'nombre', operador: 'contiene', valores: ['pérez'] },
          { campo: 'naturaleza', operador: 'igual', valores: ['cliente', 'proveedor'] },
          { campo: 'fechaCreacion', operador: 'mayorIgual', valores: ['2026-01-01'] },
        ],
      },
    },
  })
  @ApiResponse({ status: 200, description: '{ filas: TerceroFila[], total }' })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  @ApiResponse({ status: 403, description: 'Sin el permiso societe.lire' })
  async consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: TerceroFila[]; total: number }> {
    return this.listado.consultar(cuerpo, {
      entidad: actor.entity,
      comercial: await comercialDeSesion(this.sesiones, this.acceso, actor),
    });
  }

  @Get('catalogos')
  @ApiOperation({
    summary: 'Opciones de la ficha: tipos de documento, países, ciudades, CIIU, comerciales…',
  })
  catalogos(@UsuarioActual() actor: UsuarioAutenticado): Promise<CatalogosTercero> {
    return this.fichas.catalogos(actor);
  }

  @Get('departamentos/:idPais')
  @ApiOperation({ summary: 'Departamentos de un país (terceros del exterior)' })
  async departamentos(
    @Param('idPais', ParseIntPipe) idPais: number,
  ): Promise<{ departamentos: OpcionTercero[] }> {
    return { departamentos: await this.fichas.departamentos(idPais) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha del tercero' })
  @ApiResponse({ status: 404, description: '{ error: "El tercero no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TerceroVista> {
    return this.fichas.ficha(actor, id);
  }

  @Post()
  @PermisoWeb('societe.creer')
  @ApiOperation({ summary: 'Crear tercero (los códigos vacíos se asignan al guardar)' })
  @ApiBody({
    schema: {
      example: {
        nombre: 'Distribuidora Andina SAS',
        tipoDocumento: 'NIT',
        documento: '900123456',
        cliente: 1,
        proveedor: false,
        idPais: 70,
        idCiudad: 169,
        direccion: 'Cra 7 # 12-34',
        correo: 'compras@andina.co',
        ciiu: ['4631'],
        cupoBase: '5000000',
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Ficha del tercero creado' })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  @ApiResponse({ status: 409, description: '{ error } documento o código repetido' })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<TerceroVista> {
    return this.fichas.crear(actor, cuerpo);
  }

  @Put(':id')
  @PermisoWeb('societe.creer')
  @ApiOperation({ summary: 'Editar tercero (mismos campos que crear)' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<TerceroVista> {
    return this.fichas.actualizar(actor, id, cuerpo);
  }

  @Post(':id/cupo/recalcular')
  @HttpCode(200)
  @PermisoWeb('societe.creer')
  @ApiOperation({ summary: 'Recalcular el cupo actual (cupo base − saldo pendiente)' })
  recalcularCupo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TerceroVista> {
    return this.fichas.recalcularCupo(actor, id);
  }

  @Get(':id/eliminable')
  @PermisoWeb('societe.supprimer')
  @ApiOperation({ summary: '¿Se puede eliminar? (no debe tener documentos ni registros)' })
  eliminable(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<EliminableTercero> {
    return this.fichas.eliminable(actor, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('societe.supprimer')
  @ApiOperation({ summary: 'Eliminar tercero sin registros (409 con el motivo si los tiene)' })
  @ApiResponse({
    status: 409,
    description: '{ error: "Tiene registros en: … Desactívelo (estado Cerrado) en su lugar." }',
  })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.fichas.eliminar(actor, id);
  }

  // ── Notas, documentos y eventos ─────────────────────────────────────────────────────────

  @Get(':id/notas')
  @ApiOperation({ summary: 'Notas pública y privada del tercero' })
  async notas(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.pestanas.notas(actor, id, await this.tiene(actor));
  }

  @Put(':id/notas')
  @ApiOperation({ summary: 'Guardar notas (societe.creer)' })
  @ApiBody({ schema: { example: { publica: 'Atiende de 8 a 12', privada: null } } })
  async guardarNotas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.pestanas.guardarNotas(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id/eventos')
  @ApiOperation({
    summary: 'Eventos de la agenda del tercero (sin agenda.allactions.read, solo los propios)',
  })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ) {
    return this.pestanas.eventos(actor, id, consulta, await this.tiene(actor));
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos del tercero (carpeta documents/societe/<id> de Dolibarr)' })
  async documentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pestanas.listarDocumentos(actor, id, await this.tiene(actor));
  }

  @Post(':id/documentos')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir un documento (campo "archivo"; máximo MAIN_UPLOAD_DOC)' })
  @ApiResponse({ status: 409, description: '{ error: "Ya existe un documento …" }' })
  @ApiResponse({ status: 413, description: 'Archivo demasiado grande' })
  async subirDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.pestanas.subirDocumento(actor, id, archivo, await this.tiene(actor));
  }

  @Get(':id/documentos/:nombre')
  @ApiOperation({
    summary: 'Descargar un documento (?ver=1: vista previa de imágenes, PDF y texto)',
  })
  async descargarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.pestanas.abrirDocumento(actor, id, nombre), ver);
  }

  @Delete(':id/documentos/:nombre')
  @ApiOperation({ summary: 'Eliminar un documento' })
  async eliminarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
  ) {
    return this.pestanas.eliminarDocumento(actor, id, nombre, await this.tiene(actor));
  }
}
