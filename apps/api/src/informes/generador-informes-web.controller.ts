import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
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
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  ConsultaIaService,
  CorreoInformeService,
  DiccionarioDatosService,
  FormatoPdfInformesService,
  GeneradorInformesService,
  MAX_BYTES_IMAGEN_FORMATO,
  MAX_DESTINATARIOS_CORREO,
  MAX_FILAS_FORMATO_PDF,
  MAX_FILAS_GENERADOR,
  MAX_FILAS_REPORTE_IA,
  MenusInformesService,
  ReporteIaService,
} from '@erp/domain/informes';
import { LimiteSolicitudes, LimiteSolicitudesGuard } from '@erp/shared';

/** Permiso «Ver Generador de Informe» del módulo informes de Dolibarr. */
const PERMISO = 'informes.informes.ver_consulta_dinamica';
/** «Actualizar todas las consultas del Generador de Informe (aunque no sean propias)». */
const PERMISO_ACTUALIZAR_TODAS = 'informes.informes.actualizar_todas_consultas';

function id(valor: string): number {
  if (!/^\d+$/.test(valor) || Number(valor) <= 0) throw new NotFoundException();
  return Number(valor);
}

/**
 * Generador de informes de la aplicación web (/m/generador-informes; reemplaza
 * custom/informes/consulta_dinamica.php): catálogo de tablas, ejecución de solo lectura y las
 * consultas guardadas (las mismas de Dolibarr).
 */
@ApiTags('Web: informes')
@Controller('web/informes/generador')
@UseGuards(LimiteSolicitudesGuard, SesionWebGuard)
@PermisoWeb(PERMISO)
export class GeneradorInformesWebController {
  constructor(
    private readonly generador: GeneradorInformesService,
    private readonly diccionario: DiccionarioDatosService,
    private readonly menus: MenusInformesService,
    private readonly ia: ConsultaIaService,
    private readonly sesiones: SesionWebService,
    private readonly formatoPdf: FormatoPdfInformesService,
    private readonly correoInforme: CorreoInformeService,
    private readonly reporteIa: ReporteIaService,
  ) {}

  private puedeTodas(actor: UsuarioAutenticado): Promise<boolean> {
    return this.sesiones.tienePermiso(actor, PERMISO_ACTUALIZAR_TODAS);
  }

  @Get('tablas')
  @ApiOperation({ summary: 'Tablas de la base con su nombre del diccionario de datos' })
  @ApiResponse({ status: 200, description: '[{ nombre, alias, descripcion, filas }]' })
  tablas() {
    return this.generador.tablas();
  }

  @Get('tablas/:tabla/columnas')
  @ApiOperation({ summary: 'Columnas de una tabla (sin las protegidas)' })
  @ApiResponse({
    status: 200,
    description: '{ tabla, columnas: [{ nombre, alias, descripcion, tipo, pk, formato, ancho }] }',
  })
  @ApiResponse({ status: 404, description: '{ error: "Tabla no encontrada." }' })
  columnas(@Param('tabla') tabla: string) {
    return this.generador.columnas(tabla);
  }

  @Get('tablas/:tabla/relaciones')
  @ApiOperation({ summary: 'Relaciones de una tabla con cualquier otra (hasta 40)' })
  relacionesDe(@Param('tabla') tabla: string) {
    return this.generador.relacionesDe(tabla);
  }

  @Get('relaciones')
  @ApiOperation({
    summary: 'Relaciones entre tablas (claves foráneas y las del diccionario)',
    description: '`?tablas=llx_facture,llx_facturedet`',
  })
  relaciones(@Query('tablas') tablas: unknown) {
    const lista = typeof tablas === 'string' ? tablas.split(',').map((t) => t.trim()) : [];
    return this.generador.relaciones(lista.filter((t) => t !== ''));
  }

  @Post('ejecutar')
  @HttpCode(200)
  @LimiteSolicitudes(60)
  @ApiOperation({
    summary: 'Ejecuta una consulta (solo lectura, 15 s como máximo)',
    description: `\`{ payload }\` con la consulta de la pantalla o \`{ id }\` de una guardada; \`limite\` opcional (máximo ${MAX_FILAS_GENERADOR}).`,
  })
  @ApiResponse({
    status: 200,
    description:
      '{ sql, columnas: [{ nombre, formato, ancho }], filas, truncado, limite, ocultas }',
  })
  @ApiResponse({ status: 400, description: '{ error: "No se pudo ejecutar la consulta: …" }' })
  ejecutar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.generador.ejecutar(actor, cuerpo);
  }

  @Get('empresa')
  @ApiOperation({ summary: 'Datos de la empresa para el encabezado de los informes' })
  @ApiResponse({ status: 200, description: '{ nombre, nit, direccion, ciudad, telefono, correo }' })
  empresa() {
    return this.generador.empresa();
  }

  @Post('pdf')
  @HttpCode(200)
  @LimiteSolicitudes(30)
  @ApiOperation({
    summary: 'PDF de la consulta con su «Formato PDF» (application/pdf)',
    description: `El navegador manda lo que muestra: \`{ titulo, columnas: [{ nombre, titulo, alinea L|C|R, ancho? }], filas (hasta ${MAX_FILAS_FORMATO_PDF}), totales, estilos, variables, formato }\`. Sin elementos en el lienzo usa el formato estándar.`,
  })
  @ApiResponse({ status: 400, description: '{ error: "PDF inválido (…)." }' })
  async pdf(@Body() cuerpo: unknown): Promise<StreamableFile> {
    const r = await this.formatoPdf.pdf(cuerpo);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Post('correo')
  @HttpCode(200)
  @LimiteSolicitudes(10)
  @ApiOperation({
    summary: 'Envía el informe por correo (o devuelve la vista previa)',
    description: `\`{ asunto, cuerpo (texto), destinatarios: [correo] (hasta ${MAX_DESTINATARIOS_CORREO}), cc: "a@x, b@y", variables, vistaPrevia?, pdf? }\`: \`pdf\` es el mismo cuerpo de POST pdf y se adjunta. Con \`vistaPrevia\` devuelve el asunto y el cuerpo con las variables $_xxx sustituidas, sin enviar.`,
  })
  @ApiResponse({ status: 200, description: '{ ok, enviados, adjuntoPdf } | { asunto, cuerpo }' })
  @ApiResponse({ status: 400, description: '{ error: "Correo inválido: …" }' })
  @ApiResponse({ status: 502, description: '{ error: "No se pudo enviar el correo. …" }' })
  correo(@Body() cuerpo: unknown) {
    return this.correoInforme.enviar(cuerpo);
  }

  @Get('formato/fondos')
  @ApiOperation({ summary: 'Fondos de página del «Formato PDF»: los incluidos y los subidos' })
  @ApiResponse({ status: 200, description: '[{ valor, nombre, imagen (data URL), propio }]' })
  fondos() {
    return this.formatoPdf.fondos();
  }

  @Get('formato/imagen')
  @ApiOperation({ summary: 'Una imagen del «Formato PDF» (img:… o custom:…) para el lienzo' })
  async imagenFormato(@Query('valor') valor = ''): Promise<StreamableFile> {
    const img = await this.formatoPdf.imagen(valor);
    if (!img) throw new NotFoundException();
    return new StreamableFile(img.datos, {
      type: img.tipo === 'png' ? 'image/png' : 'image/jpeg',
    });
  }

  @Post('formato/:destino')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_IMAGEN_FORMATO, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Sube una imagen (PNG/JPG) o un fondo de página (PNG) del «Formato PDF»',
    description: 'destino `imagen` o `fondo`; campo "archivo"; hasta 4 MB.',
  })
  @ApiResponse({ status: 200, description: '{ valor: "img:<hex>.png" | "custom:<hex>.png" }' })
  subirFormato(
    @Param('destino') destino: string,
    @UploadedFile() archivo: { buffer: Buffer } | undefined,
  ) {
    if (destino !== 'imagen' && destino !== 'fondo') throw new NotFoundException();
    return this.formatoPdf.subir(destino, archivo?.buffer);
  }

  @Post('subconsulta')
  @HttpCode(200)
  @LimiteSolicitudes(120)
  @ApiOperation({
    summary: 'Detalle «Subconsulta» de una fila del resultado',
    description:
      '`{ payload } | { id }`, `nivel` (0 = la del resultado), `padre` ({ SLUG: valor } de las columnas de referencia, para `$_PADRE_<SLUG>`) y `entradas`. Solo lectura, hasta 2000 filas.',
  })
  @ApiResponse({ status: 200, description: '{ sql, columnas, filas, truncado, limite, ocultas }' })
  subconsulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.generador.subconsulta(actor, cuerpo);
  }

  @Post('opciones-entrada')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Opciones de una lista de Entrada (barra Parámetros)',
    description:
      '`{ payload } | { id }` y `indice` del filtro: las opciones escritas a mano o las de su SQL (hasta 500).',
  })
  @ApiResponse({ status: 200, description: '[{ valor, etiqueta }]' })
  opcionesEntrada(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.generador.opcionesEntrada(actor, cuerpo);
  }

  @Post('sql')
  @HttpCode(200)
  @ApiOperation({
    summary: 'El SQL de una consulta, sin ejecutarla',
    description: '`{ payload }` o `{ id }`, como ejecutar.',
  })
  @ApiResponse({ status: 200, description: '{ sql }' })
  sql(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.generador.sql(actor, cuerpo);
  }

  @Get('consultas')
  @ApiOperation({ summary: 'Consultas guardadas' })
  listar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.generador.listar(actor);
  }

  @Get('consultas/:id')
  @ApiOperation({ summary: 'Una consulta guardada con su contenido (payload)' })
  obtener(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') valor: string) {
    return this.generador.obtener(actor, id(valor));
  }

  @Post('consultas')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Guarda una consulta',
    description: '`{ id?, nombre, descripcion, payload }`: sin `id` crea una nueva.',
  })
  @ApiResponse({ status: 200, description: '{ id, creada }' })
  async guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.generador.guardar(actor, cuerpo, await this.puedeTodas(actor));
  }

  @Delete('consultas/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Elimina una consulta (su autor o un administrador)' })
  async eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') valor: string) {
    await this.generador.eliminar(actor, id(valor));
  }

  // ── Consultas predeterminadas ─────────────────────────────────────────────────────────────

  @Get('plantillas')
  @ApiOperation({
    summary: 'Plantillas personalizadas de «Consultas predeterminadas»',
    description: 'El SQL solo se devuelve a un administrador.',
  })
  plantillas(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.generador.plantillas(actor);
  }

  // ── Diccionario de datos ──────────────────────────────────────────────────────────────────

  @Get('diccionario')
  @ApiOperation({ summary: 'Tablas de la base con su entrada del diccionario de datos' })
  tablasDiccionario() {
    return this.diccionario.tablas();
  }

  @Get('diccionario/:tabla')
  @ApiOperation({ summary: 'Una tabla del diccionario con todas sus columnas' })
  @ApiResponse({ status: 404, description: '{ error: "Tabla no encontrada." }' })
  detalleDiccionario(@Param('tabla') tabla: string) {
    return this.diccionario.detalle(tabla);
  }

  @Put('diccionario/:tabla')
  @ApiOperation({
    summary: 'Guarda la tabla y sus columnas en el diccionario',
    description:
      '`{ alias, descripcion, palabrasClaveIa, visible, campos: [{ nombre, alias, descripcion, visible, orden, formato, fija, ancho }] }`. Administrador o «Actualizar todas las consultas».',
  })
  async guardarDiccionario(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tabla') tabla: string,
    @Body() cuerpo: unknown,
  ) {
    return this.diccionario.guardar(actor, tabla, cuerpo, await this.puedeTodas(actor));
  }

  @Post('diccionario/:tabla/sugerir-ia')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Completar con IA: propone nombre y descripción de la tabla y sus columnas',
    description:
      'No guarda nada. `{ tabla: { alias, descripcion, palabrasClaveIa }, campos: [{ nombre, alias, descripcion }] }`. Administrador o «Actualizar todas las consultas».',
  })
  @ApiResponse({ status: 502, description: '{ error: "La IA no devolvió una propuesta válida…" }' })
  async sugerirDiccionario(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tabla') tabla: string,
  ) {
    return this.ia.sugerirDiccionario(actor, tabla, await this.puedeTodas(actor));
  }

  // ── Organizar menús ───────────────────────────────────────────────────────────────────────

  @Get('menus')
  @ApiOperation({ summary: 'Carpetas del menú Informes y en cuál aparece cada consulta' })
  menusListar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.menus.listar(actor);
  }

  @Post('menus')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crea una carpeta del menú (`{ nombre, icono? }`)' })
  async menusCrear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.menus.guardarCarpeta(actor, null, cuerpo, await this.puedeTodas(actor));
  }

  @Put('menus/:id')
  @ApiOperation({ summary: 'Renombra una carpeta del menú (`{ nombre, icono? }`)' })
  async menusActualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
    @Body() cuerpo: unknown,
  ) {
    return this.menus.guardarCarpeta(actor, id(valor), cuerpo, await this.puedeTodas(actor));
  }

  @Delete('menus/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Elimina una carpeta vacía del menú' })
  async menusEliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') valor: string) {
    await this.menus.eliminarCarpeta(actor, id(valor), await this.puedeTodas(actor));
  }

  @Put('consultas/:id/menu')
  @ApiOperation({
    summary: 'Cambia la carpeta del menú de una consulta',
    description:
      '`{ grupo, menuNombre?, menuIcono? }`: grupo -1 = fuera del menú, 0 = carpeta predeterminada.',
  })
  async moverConsulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
    @Body() cuerpo: unknown,
  ) {
    return this.menus.moverConsulta(actor, id(valor), cuerpo, await this.puedeTodas(actor));
  }

  // ── Consulta Inteligente (IA) ─────────────────────────────────────────────────────────────

  @Get('ia')
  @ApiOperation({ summary: 'Proveedor y modelo de IA configurados (nunca la API key)' })
  iaInfo() {
    return this.ia.info();
  }

  @Post('ia')
  @HttpCode(200)
  @LimiteSolicitudes(20)
  @ApiOperation({
    summary: 'Genera un SELECT a partir de un pedido en español (`{ pedido }`)',
    description: 'Devuelve el SQL, la explicación y una vista previa de las primeras filas.',
  })
  iaGenerar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ia.generar(actor, cuerpo);
  }

  @Post('ia/probar')
  @HttpCode(200)
  @LimiteSolicitudes(60)
  @ApiOperation({ summary: 'Prueba un SELECT editado a mano (`{ sql }`, solo administradores)' })
  iaProbar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ia.probar(actor, cuerpo);
  }

  @Get('ia/historial')
  @ApiOperation({ summary: 'Historial de la Consulta Inteligente (últimos 200)' })
  iaHistorial(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.ia.historial(actor);
  }

  @Post('ia/historial')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Guarda en el historial un SQL usado',
    description: '`{ pedido, sql, explicacion, modelo, tokensEntrada, tokensSalida }`',
  })
  iaGuardarHistorial(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ia.guardarHistorial(actor, cuerpo);
  }

  @Delete('ia/historial/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Elimina una entrada del historial (su autor o un administrador)' })
  async iaEliminarHistorial(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
  ) {
    await this.ia.eliminarHistorial(actor, id(valor));
  }

  @Get('ia/reglas')
  @ApiOperation({ summary: 'Reglas que la IA respeta siempre' })
  iaReglas() {
    return this.ia.reglasTodas();
  }

  @Post('ia/reglas')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crea una regla (`{ texto, activo }`)' })
  async iaCrearRegla(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ia.guardarRegla(actor, null, cuerpo, await this.puedeTodas(actor));
  }

  @Put('ia/reglas/:id')
  @ApiOperation({ summary: 'Cambia una regla (`{ texto, activo }`)' })
  async iaCambiarRegla(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
    @Body() cuerpo: unknown,
  ) {
    return this.ia.guardarRegla(actor, id(valor), cuerpo, await this.puedeTodas(actor));
  }

  @Delete('ia/reglas/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Elimina una regla' })
  async iaEliminarRegla(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') valor: string) {
    await this.ia.eliminarRegla(actor, id(valor), await this.puedeTodas(actor));
  }

  @Get('ia/ejemplos')
  @ApiOperation({ summary: 'Biblioteca de ejemplos (pedido → SQL correcto)' })
  iaEjemplos() {
    return this.ia.ejemplosTodos();
  }

  @Post('ia/ejemplos')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Crea un ejemplo',
    description: '`{ pedido, sql, descripcion, etiquetas, activo, orden }`',
  })
  async iaCrearEjemplo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ia.guardarEjemplo(actor, null, cuerpo, await this.puedeTodas(actor));
  }

  @Put('ia/ejemplos/:id')
  @ApiOperation({ summary: 'Cambia un ejemplo' })
  async iaCambiarEjemplo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
    @Body() cuerpo: unknown,
  ) {
    return this.ia.guardarEjemplo(actor, id(valor), cuerpo, await this.puedeTodas(actor));
  }

  @Delete('ia/ejemplos/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Elimina un ejemplo' })
  async iaEliminarEjemplo(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') valor: string) {
    await this.ia.eliminarEjemplo(actor, id(valor), await this.puedeTodas(actor));
  }

  @Get('ia/relaciones')
  @ApiOperation({ summary: 'Relaciones (JOIN) conocidas que usa la IA' })
  iaRelaciones() {
    return this.ia.relacionesTodas();
  }

  @Post('ia/relaciones')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Crea una relación',
    description: '`{ tablaA, campoA, tablaB, campoB, descripcion, activo, orden }`',
  })
  async iaCrearRelacion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ia.guardarRelacion(actor, null, cuerpo, await this.puedeTodas(actor));
  }

  @Put('ia/relaciones/:id')
  @ApiOperation({ summary: 'Cambia una relación' })
  async iaCambiarRelacion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
    @Body() cuerpo: unknown,
  ) {
    return this.ia.guardarRelacion(actor, id(valor), cuerpo, await this.puedeTodas(actor));
  }

  @Delete('ia/relaciones/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Elimina una relación' })
  async iaEliminarRelacion(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') valor: string) {
    await this.ia.eliminarRelacion(actor, id(valor), await this.puedeTodas(actor));
  }

  @Delete('ia/cache')
  @ApiOperation({ summary: 'Vacía la caché de respuestas de la IA' })
  async iaLimpiarCache(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.ia.limpiarCache(actor, await this.puedeTodas(actor));
  }
  // ── Reporte IA ──────────────────────────────────────────────────────────────────

  @Get('reporte-ia/tipos')
  @ApiOperation({ summary: 'Tipos de análisis del Reporte IA (los mismos del Dashboard)' })
  @ApiResponse({
    status: 200,
    description: '[{ id, nombre, descripcion, icono, color, reglas, porDefecto, propia }]',
  })
  reporteTipos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.reporteIa.tipos(actor);
  }

  @Post('reporte-ia/tipos')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Crea un tipo de análisis',
    description: '`{ nombre, descripcion, reglas }`',
  })
  async reporteCrearTipo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.reporteIa.guardarTipo(actor, null, cuerpo, await this.puedeTodas(actor));
  }

  @Put('reporte-ia/tipos/:id')
  @ApiOperation({
    summary: 'Cambia un tipo de análisis',
    description: 'Los «por defecto», solo un administrador; los demás, su autor.',
  })
  async reporteCambiarTipo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
    @Body() cuerpo: unknown,
  ) {
    return this.reporteIa.guardarTipo(actor, id(valor), cuerpo, await this.puedeTodas(actor));
  }

  @Delete('reporte-ia/tipos/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Borra un tipo de análisis (no los «por defecto»)' })
  async reporteEliminarTipo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') valor: string,
  ) {
    await this.reporteIa.eliminarTipo(actor, id(valor), await this.puedeTodas(actor));
  }

  @Post('reporte-ia/generar')
  @HttpCode(200)
  @LimiteSolicitudes(10)
  @ApiOperation({
    summary: 'La IA analiza el resultado de la consulta',
    description: `\`{ payload } | { id }\`, \`entradas\`, \`tipoId\`, \`titulo\`. La consulta se ejecuta aquí (hasta ${MAX_FILAS_REPORTE_IA} filas) con los permisos del usuario.`,
  })
  @ApiResponse({
    status: 200,
    description:
      '{ titulo, tipoId, tipoNombre, columnas, filasTotal, filasAnalizadas, observacion, recomendaciones, modelo, tokensEntrada, tokensSalida }',
  })
  reporteGenerar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.reporteIa.generar(actor, cuerpo);
  }

  @Post('reporte-ia/pdf')
  @HttpCode(200)
  @LimiteSolicitudes(30)
  @ApiOperation({
    summary: 'PDF del reporte (application/pdf); queda en el historial',
    description:
      '`{ idConsulta, titulo, tipoNombre, modelo, analisis: [{ titulo, observacion, recomendaciones }], graficas: [{ titulo, imagen (PNG data URL) }] }`',
  })
  async reportePdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<StreamableFile> {
    const r = await this.reporteIa.pdf(actor, cuerpo);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get('reporte-ia/historial')
  @ApiOperation({
    summary: 'Reportes guardados de una consulta (?consulta=id) o, sin ella, los propios',
  })
  @ApiResponse({ status: 200, description: '[{ id, titulo, tipoNombre, fecha, autor, propia }]' })
  reporteHistorial(@UsuarioActual() actor: UsuarioAutenticado, @Query('consulta') consulta = '') {
    return this.reporteIa.historial(actor, /^\d+$/.test(consulta) ? Number(consulta) : null);
  }

  @Post('reporte-ia/historial')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Guarda el reporte en el historial (sin PDF)',
    description: '`{ idConsulta, titulo, tipoNombre, modelo, analisis }`',
  })
  reporteGuardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.reporteIa.guardar(actor, cuerpo);
  }

  @Get('reporte-ia/historial/:id/pdf')
  @ApiOperation({ summary: 'PDF de un reporte guardado (sin gráficas)' })
  async reportePdfGuardado(@Param('id') valor: string): Promise<StreamableFile> {
    const r = await this.reporteIa.pdfGuardado(id(valor));
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Delete('reporte-ia/historial/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Borra un reporte guardado (su autor o un administrador)' })
  async reporteEliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') valor: string) {
    await this.reporteIa.eliminar(actor, id(valor));
  }
}
