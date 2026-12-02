import { createReadStream } from 'node:fs';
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
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  ActualizacionPosWebService,
  CarruselPosWebService,
  MAX_BYTES_IMAGEN_CARRUSEL,
  MAX_IMAGENES_CARRUSEL,
  InstaladoresPosWebService,
  TAMANO_PARTE_INSTALADOR,
  BoldWebService,
  CajasWebService,
  WompiWebService,
  TarifasPasarelasWebService,
  TurnosPosWebService,
  DomiciliosPosWebService,
  ComisionesMetodoWebService,
  ConfiguracionPosWebService,
  ImagenesPosWebService,
  MAX_BYTES_IMAGEN_POS,
  type FormularioConfiguracionPos,
  type ResultadoConfiguracionPos,
} from '@erp/domain/pos';

/**
 * Configuración del POS de la aplicación web (reemplaza custom/integrospos/admin/pos.php y
 * backend/setPosConfig.php). Solo administradores, como en integros (lo revisa el servicio).
 */
@ApiTags('Web: configuración del POS')
@Controller('web/configuracion-pos')
@UseGuards(SesionWebGuard)
export class ConfiguracionPosWebController {
  constructor(
    private readonly configuracion: ConfiguracionPosWebService,
    private readonly imagenes: ImagenesPosWebService,
    private readonly comisiones: ComisionesMetodoWebService,
    private readonly cajas: CajasWebService,
    private readonly domicilios: DomiciliosPosWebService,
    private readonly turnos: TurnosPosWebService,
    private readonly tarifas: TarifasPasarelasWebService,
    private readonly wompi: WompiWebService,
    private readonly bold: BoldWebService,
    private readonly actualizacion: ActualizacionPosWebService,
    private readonly instaladores: InstaladoresPosWebService,
    private readonly carrusel: CarruselPosWebService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Parámetros del POS con sus valores y opciones' })
  @ApiResponse({ status: 403, description: '{ error } no es administrador' })
  formulario(@UsuarioActual() actor: UsuarioAutenticado): Promise<FormularioConfiguracionPos> {
    return this.configuracion.formulario(actor);
  }

  @Get('clientes')
  @ApiOperation({
    summary: 'Buscar clientes para el cliente predeterminado (?q=nombre o documento)',
  })
  clientes(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.configuracion.buscarClientes(actor, q ?? '');
  }

  @Put()
  @ApiOperation({
    summary:
      'Guardar parámetros (solo los enviados). Audita (config_pos) y avisa a las cajas (ConfiguracionPOSCambiada)',
  })
  @ApiBody({ schema: { example: { valores: { VENTAS_SIN_STOCK: '1', ALTO_FILAS: '40' } } } })
  @ApiResponse({ status: 400, description: '{ error } valor inválido' })
  guardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardar(actor, cuerpo);
  }

  @Get('facturacion')
  @ApiOperation({ summary: 'Interruptor y color del POS por tipo de facturación' })
  facturacion(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.configuracion.facturacion(actor);
  }

  @Put('facturacion')
  @ApiOperation({
    summary: 'Guardar el interruptor y el color de un tipo de facturación (avisa a las cajas)',
  })
  @ApiBody({
    schema: { example: { constante: 'FACTURA_POS', activo: true, color: '#1f3a93ff' } },
  })
  guardarFacturacion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardarFacturacion(actor, cuerpo);
  }

  // ── Imágenes POS ──

  @Get('imagenes')
  @ApiOperation({ summary: 'Logo, fondo del inicio de sesión y encabezado de la tirilla' })
  listarImagenes(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.imagenes.listar(actor);
  }

  @Get('imagenes/:tipo/archivo')
  @ApiOperation({ summary: 'La imagen actual (tipo: logo | home | otro)' })
  async verImagen(@UsuarioActual() actor: UsuarioAutenticado, @Param('tipo') tipo: string) {
    const r = await this.imagenes.abrir(actor, tipo);
    return new StreamableFile(createReadStream(r.ruta), { type: r.mime, disposition: 'inline' });
  }

  @Post('imagenes/:tipo')
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_IMAGEN_POS, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Reemplazar una imagen (campo "archivo": PNG, JPG, GIF o WebP, hasta 10 MB)',
  })
  subirImagen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.imagenes.subir(actor, tipo, archivo);
  }

  // ── Datáfono ──

  @Get('datafono')
  @ApiOperation({ summary: 'Configuración del datáfono (las claves no se devuelven)' })
  datafono(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.configuracion.datafono(actor);
  }

  @Put('datafono')
  @ApiOperation({ summary: 'Guardar el datáfono (clave vacía = no cambia); avisa a las cajas' })
  @ApiBody({ schema: { example: { valores: { INTEGROSPOS_DATAFONO_TIEMPO_VALIDACION: '60' } } } })
  guardarDatafono(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardarDatafono(actor, cuerpo);
  }

  // ── Comisión por método de pago ──

  @Get('comisiones-metodo')
  @ApiOperation({ summary: 'Comisiones por método de pago, métodos con etiqueta POS y servicios' })
  comisionesMetodo(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.comisiones.pantalla(actor);
  }

  @Post('comisiones-metodo')
  @ApiOperation({ summary: 'Agregar una comisión (audita y avisa a las cajas)' })
  @ApiBody({
    schema: {
      example: {
        fkAccount: 9,
        fkProduct: 120,
        porcentaje: '2.5',
        montoFijo: '0',
        agregarAutomatico: true,
        pedirPin: false,
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error, campo } dato inválido o método repetido' })
  crearComision(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.comisiones.guardar(actor, null, cuerpo);
  }

  @Put('comisiones-metodo/:id')
  @ApiOperation({ summary: 'Editar una comisión' })
  @ApiResponse({ status: 404, description: '{ error } la comisión ya no existe' })
  editarComision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.comisiones.guardar(actor, id, cuerpo);
  }

  @Put('comisiones-metodo/:id/:campo')
  @ApiOperation({
    summary:
      'Activar, agregar automáticamente o pedir PIN (campo: activo | agregarAutomatico | pedirPin)',
  })
  @ApiBody({ schema: { example: { valor: true } } })
  siNoComision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('campo') campo: string,
    @Body() cuerpo: unknown,
  ) {
    return this.comisiones.cambiarSiNo(actor, id, campo, cuerpo);
  }

  @Delete('comisiones-metodo/:id')
  @ApiOperation({ summary: 'Eliminar una comisión' })
  eliminarComision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.comisiones.eliminar(actor, id);
  }

  // ── Cajas ──

  @Get('cajas')
  @ApiOperation({ summary: 'Cajas, catálogo (sucursales, almacenes, resoluciones) y modo' })
  listarCajas(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.cajas.pantalla(actor);
  }

  @Post('cajas')
  @ApiOperation({ summary: 'Crear una caja (código con MASK_CODIGO); audita y avisa CajaCambiada' })
  @ApiBody({
    schema: {
      example: { name: 'Caja 1', activo: true, almacenes: [1], resolucionPos: 2 },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido o nombre repetido' })
  crearCaja(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cajas.guardar(actor, null, cuerpo);
  }

  @Put('cajas/:id')
  @ApiOperation({ summary: 'Editar una caja' })
  @ApiResponse({ status: 404, description: '{ error } Caja no encontrada' })
  editarCaja(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cajas.guardar(actor, id, cuerpo);
  }

  @Put('cajas/:id/activo')
  @ApiOperation({ summary: 'Activar o desactivar una caja' })
  @ApiBody({ schema: { example: { activo: false } } })
  activarCaja(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cajas.activar(actor, id, cuerpo);
  }

  @Delete('cajas/:id')
  @ApiOperation({ summary: 'Eliminar una caja y sus almacenes habilitados' })
  eliminarCaja(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cajas.eliminar(actor, id);
  }

  // ── Domicilios ──

  @Get('domicilios')
  @ApiOperation({ summary: 'Tipos de domicilio y servicios a la venta' })
  listarDomicilios(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.domicilios.pantalla(actor);
  }

  @Post('domicilios')
  @ApiOperation({ summary: 'Agregar un tipo de domicilio (audita y avisa a las cajas)' })
  @ApiBody({
    schema: { example: { tipo: 'Express', descripcion: 'Menos de 1 hora', fkProduct: 120 } },
  })
  crearDomicilio(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.domicilios.guardar(actor, null, cuerpo);
  }

  @Put('domicilios/:id')
  @ApiOperation({ summary: 'Editar un tipo de domicilio' })
  editarDomicilio(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.domicilios.guardar(actor, id, cuerpo);
  }

  @Put('domicilios/:id/activo')
  @ApiOperation({ summary: 'Activar o desactivar un tipo de domicilio' })
  @ApiBody({ schema: { example: { activo: false } } })
  activarDomicilio(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.domicilios.activar(actor, id, cuerpo);
  }

  @Delete('domicilios/:id')
  @ApiOperation({ summary: 'Eliminar un tipo de domicilio sin uso' })
  @ApiResponse({ status: 409, description: '{ error } el tipo está en domicilios' })
  eliminarDomicilio(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.domicilios.eliminar(actor, id);
  }

  // ── Turnos ──

  @Get('turnos')
  @ApiOperation({ summary: 'Turnos del POS (por hora de inicio)' })
  listarTurnos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.turnos.listar(actor);
  }

  @Post('turnos')
  @ApiOperation({ summary: 'Crear un turno (audita y avisa TurnoCambiado)' })
  @ApiBody({
    schema: { example: { nombre: 'Mañana', horaInicio: '06:00', horaFin: '14:00', activo: true } },
  })
  crearTurno(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.guardar(actor, null, cuerpo);
  }

  @Put('turnos/:id')
  @ApiOperation({ summary: 'Editar un turno' })
  editarTurno(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.turnos.guardar(actor, id, cuerpo);
  }

  @Put('turnos/:id/activo')
  @ApiOperation({ summary: 'Activar o desactivar un turno' })
  @ApiBody({ schema: { example: { activo: false } } })
  activarTurno(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.turnos.activar(actor, id, cuerpo);
  }

  @Delete('turnos/:id')
  @ApiOperation({ summary: 'Eliminar un turno sin aperturas de caja' })
  @ApiResponse({ status: 409, description: '{ error } el turno está en aperturas de caja' })
  eliminarTurno(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.turnos.eliminar(actor, id);
  }

  // ── Comisiones Wompi / Bold ──

  @Get('tarifas-pasarelas')
  @ApiOperation({ summary: 'Tarifas Wompi / Bold y parámetros de impuestos (o las de referencia)' })
  tarifasPasarelas(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.tarifas.obtener(actor);
  }

  @Put('tarifas-pasarelas')
  @ApiOperation({ summary: 'Guardar las tarifas (INTEGROSPOS_TARIFAS_PASARELAS); audita' })
  @ApiResponse({ status: 400, description: '{ error } dato inválido o sin medios de pago' })
  guardarTarifas(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.tarifas.guardar(actor, cuerpo);
  }

  @Post('tarifas-pasarelas/restaurar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Volver a las tarifas de referencia (borra la constante)' })
  restaurarTarifas(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.tarifas.restaurar(actor);
  }

  // ── Wompi / NEQUI ──

  @Get('wompi')
  @ApiOperation({
    summary: 'Wompi de la sucursal (?sucursal=; 0 = global): sin secretos, solo si están guardados',
  })
  wompiPantalla(@UsuarioActual() actor: UsuarioAutenticado, @Query('sucursal') sucursal?: string) {
    return this.wompi.pantalla(actor, sucursal ? Number(sucursal) : undefined);
  }

  @Post('wompi')
  @UseInterceptors(FileInterceptor('qrImagen', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Guardar Wompi (campo "datos" en JSON; "qrImagen" opcional, PNG/JPG/GIF/WebP hasta 1 MB). Secreto vacío = se conserva',
  })
  @ApiResponse({
    status: 400,
    description: '{ error, errores } validación (prefijos por ambiente…)',
  })
  wompiGuardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body('datos') datos: string | undefined,
    @UploadedFile() qrImagen: { buffer: Buffer; size: number } | undefined,
  ) {
    let cuerpo: unknown;
    try {
      cuerpo = JSON.parse(datos ?? 'null');
    } catch {
      cuerpo = null;
    }
    return this.wompi.guardar(actor, cuerpo, qrImagen);
  }

  // ── Bold ──

  @Get('bold')
  @ApiOperation({
    summary: 'Bold de la sucursal (?sucursal=): sin llaves secretas, solo si están guardadas',
  })
  boldPantalla(@UsuarioActual() actor: UsuarioAutenticado, @Query('sucursal') sucursal?: string) {
    return this.bold.pantalla(actor, sucursal ? Number(sucursal) : undefined);
  }

  @Put('bold')
  @ApiOperation({ summary: 'Guardar Bold (llave cifrada vacía = se conserva; quitar* las borra)' })
  @ApiResponse({ status: 400, description: '{ error, errores } validación' })
  boldGuardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.bold.guardar(actor, cuerpo);
  }

  @Post('bold/datafonos')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Datáfonos vinculados y métodos de pago de la cuenta Bold (con la llave escrita o la guardada)',
  })
  @ApiBody({ schema: { example: { sucursal: 0, llave: '' } } })
  boldDatafonos(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.bold.datafonos(actor, cuerpo);
  }

  // ── Actualización del POS ──

  @Get('actualizacion')
  @ApiOperation({ summary: 'Versión vigente del POS de escritorio e historial (?pagina=)' })
  actualizacionPantalla(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('pagina') pagina?: string,
  ) {
    return this.actualizacion.pantalla(actor, pagina ? Number(pagina) : 1);
  }

  @Put('actualizacion')
  @ApiOperation({
    summary:
      'Publicar versión (POS_UPDATE_*), registrar en el historial y avisar ActualizacionPosCambiada',
  })
  @ApiBody({
    schema: { example: { version: '2.4.0', build: 240, changelog: 'Mejoras', forzar: false } },
  })
  actualizacionGuardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.actualizacion.guardar(actor, cuerpo);
  }

  @Post('actualizacion/notificar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Avisar a las cajas ActualizacionPOSDisponible y marcar la publicación notificada',
  })
  actualizacionNotificar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.actualizacion.notificar(actor);
  }

  // ── Instaladores del POS (subida por partes) ──

  @Get('actualizacion/instaladores')
  @ApiOperation({
    summary: 'Instaladores publicados (pos.exe / pos.deb) y tamaño de parte para subirlos',
  })
  instaladoresEstado(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.instaladores.estado(actor);
  }

  @Post('actualizacion/instaladores/:tipo')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Iniciar la subida de un instalador (tipo: exe | deb) con su nombre y tamaño',
  })
  @ApiBody({ schema: { example: { nombre: 'pos.exe', tamano: 37081774 } } })
  instaladorIniciar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @Body() cuerpo: unknown,
  ) {
    return this.instaladores.iniciar(actor, tipo, cuerpo);
  }

  @Put('actualizacion/instaladores/subidas/:id/partes/:indice')
  @UseInterceptors(
    FileInterceptor('parte', { limits: { fileSize: TAMANO_PARTE_INSTALADOR + 1024, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Una parte (campo "parte", 8 MB salvo la última) en su posición' })
  instaladorParte(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id') id: string,
    @Param('indice', ParseIntPipe) indice: number,
    @UploadedFile() parte: { buffer: Buffer; size: number } | undefined,
  ) {
    return this.instaladores.parte(actor, id, indice, parte);
  }

  @Post('actualizacion/instaladores/subidas/:id/terminar')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Validar el instalador completo y reemplazar el publicado (historial y auditoría)',
  })
  instaladorTerminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id') id: string) {
    return this.instaladores.terminar(actor, id);
  }

  // ── Carrusel del Price Checker ──

  @Get('carrusel')
  @ApiOperation({
    summary: 'Imágenes del carrusel con su vigencia y estado (también las del disco sin registro)',
  })
  carruselListar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.carrusel.listar(actor);
  }

  @Get('carrusel/imagenes/:archivo')
  @ApiOperation({ summary: 'Una imagen del carrusel, para verla' })
  async carruselImagen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('archivo') archivo: string,
  ) {
    const r = await this.carrusel.ruta(actor, archivo);
    return new StreamableFile(createReadStream(r.ruta), { type: r.mime, disposition: 'inline' });
  }

  @Post('carrusel')
  @HttpCode(200)
  @UseInterceptors(
    FilesInterceptor('imagenes', MAX_IMAGENES_CARRUSEL, {
      limits: { fileSize: MAX_BYTES_IMAGEN_CARRUSEL },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Subir imágenes ("imagenes") con label, desde y hasta (YYYY-MM-DD): se escalan a 600×600 WebP; mínimo 400×400',
  })
  carruselSubir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
    @UploadedFiles()
    imagenes: Array<{ originalname: string; buffer: Buffer; size: number }> | undefined,
  ) {
    return this.carrusel.subir(actor, cuerpo, imagenes ?? []);
  }

  @Put('carrusel/:id/fechas')
  @ApiOperation({ summary: 'Cambiar etiqueta y vigencia de una imagen' })
  @ApiBody({ schema: { example: { label: 'Promo', desde: '2026-12-01', hasta: '2026-12-31' } } })
  carruselFechas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.carrusel.guardarFechas(actor, id, null, cuerpo);
  }

  @Post('carrusel/huerfanas/:archivo')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Registrar con su vigencia una imagen que está en el disco sin registro',
  })
  carruselHuerfana(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('archivo') archivo: string,
    @Body() cuerpo: unknown,
  ) {
    return this.carrusel.guardarFechas(actor, null, archivo, cuerpo);
  }

  @Delete('carrusel/:archivo')
  @ApiOperation({ summary: 'Eliminar una imagen del carrusel (archivo y registro)' })
  carruselEliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('archivo') archivo: string) {
    return this.carrusel.eliminar(actor, archivo);
  }
}
