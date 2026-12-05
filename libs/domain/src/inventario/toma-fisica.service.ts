import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { esClaveDuplicada, TransaccionesLegado } from '@erp/database';
import {
  formatearFechaHora,
  mbSubstr,
  MENSAJE_OTRO_USUARIO,
  phpEntero,
  phpEnteroDeEntrada,
  phpEsNumerico,
  phpNumberFormat,
  phpString,
  Reloj,
} from '@erp/shared';
import { MovimientosStockService } from './movimientos-stock.service.js';
import { TomaFisicaRepositorio, type TomaEnCurso } from './toma-fisica.repositorio.js';

/** Usuario que hace la toma: id, login y si es administrador. */
export interface UsuarioToma {
  id: number;
  login: string;
  admin: boolean;
}

/**
 * Permiso de Dolibarr `integros → tomafisica → <sub>` del usuario (generar,
 * inicializar, cerrar, ver_otra, pdf_export). Lo resuelve el controlador
 * (inventario no puede importar auth). El administrador siempre puede.
 */
export type PermisoToma = (sub: string) => Promise<boolean>;

const numero = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);
const falla = (message: string) => ({ success: false as const, message });

/** numero_toma de la petición (1 por defecto). */
function numeroToma(entrada: Record<string, unknown>): number {
  const n = phpEnteroDeEntrada(entrada.numero_toma ?? 1);
  return n > 0 ? n : 1;
}

/** `(float) str_replace(',', '.', (string) $toma)`. */
function cantidad(valor: unknown): number {
  const texto = phpString(valor).replace(/,/g, '.');
  const m = /^[ \t\n\r\v\f]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(texto);
  return m ? Number(m[0]) : 0;
}

/** rtrim(rtrim(number_format($v, 3, ',', '.'), '0'), ','). */
const sinCerosSobrantes = (v: number) =>
  phpNumberFormat(v, 3, ',', '.').replace(/0+$/, '').replace(/,+$/, '');

/**
 * Toma física de inventario (TomaFisicaService de apipos): conteo por usuario,
 * almacén y número de toma (1 o 2); el cierre crea el encabezado TOMA-0000001
 * y corrige el stock de cada producto con diferencia.
 */
@Injectable()
export class TomaFisicaService {
  private readonly logger = new Logger(TomaFisicaService.name);

  constructor(
    private readonly repositorio: TomaFisicaRepositorio,
    private readonly movimientos: MovimientosStockService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Validación común del almacén y del permiso, con los textos del módulo
   * integros de Dolibarr (apipos no los validaba: ver docs/pendientes-equipo.md).
   */
  private async verificar(
    idAlmacen: number,
    permiso: PermisoToma,
    sub: string,
    mensajePermiso: string,
  ): Promise<{ success: false; message: string } | null> {
    if (!(await this.repositorio.almacenExiste(idAlmacen)))
      return falla('El almacén no es válido.');
    if (!(await permiso(sub))) return falla(mensajePermiso);
    return null;
  }

  /** Candado de una toma (almacén + número): el conteo y el cierre no se cruzan. */
  private candado(t: TomaEnCurso) {
    return `tomafisica:${t.idAlmacen}:${t.numeroToma}`;
  }

  /**
   * Portado de TomaFisicaService::guardarLinea (apipos): guarda (upsert) el
   * conteo del producto o lo borra si `tomafisica` viene vacío.
   *
   * Corrige apipos (ADR 0004 y 0008): las validaciones "otro usuario ya lo
   * contó" y "tienes otra toma pendiente" y el guardado van bajo un candado
   * por toma (dos usuarios ya no cuentan el mismo producto a la vez); exige el
   * permiso `generar` y un almacén existente, como el módulo de Dolibarr.
   */
  async guardarLinea(entrada: Record<string, unknown>, usuario: UsuarioToma, permiso: PermisoToma) {
    const idProducto = phpEnteroDeEntrada(entrada.idproducto ?? 0);
    const idAlmacen = phpEnteroDeEntrada(entrada.idalmacen ?? 0);
    if (idProducto <= 0 || idAlmacen <= 0) return falla('Producto o almacén inválido.');
    const error = await this.verificar(
      idAlmacen,
      permiso,
      'generar',
      'No tiene permiso para generar toma física.',
    );
    if (error) return error;

    const toma: TomaEnCurso = { idUsuario: usuario.id, idAlmacen, numeroToma: numeroToma(entrada) };
    return this.transacciones.conBloqueo(this.candado(toma), async () => {
      const fila = await this.repositorio.existenciaYPrecio(idProducto, idAlmacen);
      const existencia = numero(fila?.reel);
      const precio = numero(fila?.precio);
      const tomaOtra = async () => {
        const v = await this.repositorio.tomaOtra(idProducto, toma);
        return v === null ? null : numero(v);
      };

      const valor = entrada.tomafisica;
      if (valor === null || valor === undefined || valor === '') {
        await this.repositorio.borrarLinea(idProducto, toma);
        return { success: true, deleted: true, existencia, toma_otra: await tomaOtra() };
      }
      const conteo = cantidad(valor);
      if (conteo < 0) return falla('La toma física no puede ser negativa.');

      const pendiente = phpEntero(await this.repositorio.otraTomaPendiente(toma));
      if (pendiente > 0) {
        return falla(
          `Tienes la Toma ${pendiente} pendiente en este almacén. Ciérrala o inicialízala antes de contar en la Toma ${toma.numeroToma}.`,
        );
      }
      const otro = await this.repositorio.contadoPorOtro(idProducto, toma);
      if (otro !== null && phpString(otro) !== '') {
        return falla(
          `Este producto ya fue contado en la Toma ${toma.numeroToma} por ${phpString(otro)}. Usa el otro número de toma.`,
        );
      }
      const diferencia = existencia - conteo;
      const fecha = formatearFechaHora(this.reloj.ahora());
      await this.repositorio.guardarLinea(idProducto, toma, {
        toma: conteo,
        existencia,
        diferencia,
        precio,
        fecha,
      });
      return {
        success: true,
        deleted: false,
        tomafisica: conteo,
        existencia,
        diferencia,
        toma_otra: await tomaOtra(),
        fecha,
        usuario: usuario.login,
      };
    });
  }

  /** Portado de TomaFisicaService::tomaActivaUsuario (apipos). */
  async tomasActivas(idUsuario: number) {
    const filas = await this.repositorio.tomasActivas(idUsuario);
    const nombres = await this.repositorio.nombresAlmacenes([
      ...new Set(filas.map((f) => phpEntero(f.idalmacen))),
    ]);
    const tomas = filas.map((f) => ({
      idalmacen: phpEntero(f.idalmacen),
      descripcion: nombres.get(phpEntero(f.idalmacen)) ?? '',
      numero_toma: phpEntero(f.numero_toma),
      contados: phpEntero(f.contados),
    }));
    return { success: true, total: tomas.length, tomas };
  }

  /**
   * Portado de TomaFisicaService::temporalTomaFisica (apipos).
   *
   * Corrige apipos (ADR 0008, S7): exige el permiso `generar`, y ver el conteo
   * de otro usuario exige ser administrador o tener `ver_otra` (apipos
   * mostraba el de cualquiera).
   */
  async catalogo(entrada: Record<string, unknown>, usuario: UsuarioToma, permiso: PermisoToma) {
    const idAlmacen = phpEnteroDeEntrada(entrada.idalmacen ?? 0);
    const idUsuario = phpEnteroDeEntrada(entrada.idusuario ?? 0);
    const vacio = { total: 0, productos: [] };
    if (idAlmacen <= 0 || idUsuario <= 0) {
      return { ...falla('Almacén o usuario inválido.'), ...vacio };
    }
    if (!(await permiso('generar'))) {
      return { ...falla('No tiene permiso para generar toma física.'), ...vacio };
    }
    if (idUsuario !== usuario.id && !(await permiso('ver_otra'))) {
      return { ...falla(MENSAJE_OTRO_USUARIO), ...vacio };
    }
    const filas = await this.repositorio.catalogo({
      idUsuario,
      idAlmacen,
      numeroToma: numeroToma(entrada),
    });
    const productos = filas.map((f) => ({
      idproducto: phpEntero(f.idproducto),
      ref: f.product_ref ?? '',
      descripcion: f.product_label ?? '',
      existencia: numero(f.existencia),
      cantidad: f.tomafisica !== null ? numero(f.tomafisica) : null,
      usuario: f.usuario ?? '',
    }));
    return { success: true, total: productos.length, productos };
  }

  /**
   * Portado de TomaFisicaService::inicializarToma (apipos). Corrige: exige el
   * permiso `inicializar` y un almacén existente; va bajo el candado de la toma.
   */
  async inicializar(entrada: Record<string, unknown>, usuario: UsuarioToma, permiso: PermisoToma) {
    const idAlmacen = phpEnteroDeEntrada(entrada.idalmacen ?? 0);
    if (idAlmacen <= 0) return falla('Debe seleccionar un almacén.');
    const error = await this.verificar(
      idAlmacen,
      permiso,
      'inicializar',
      'No tiene permiso para inicializar la toma física.',
    );
    if (error) return error;
    const toma: TomaEnCurso = { idUsuario: usuario.id, idAlmacen, numeroToma: numeroToma(entrada) };
    const eliminados = await this.transacciones.conBloqueo(this.candado(toma), () =>
      this.repositorio.inicializar(toma),
    );
    return {
      success: true,
      eliminados,
      message: `Toma #${toma.numeroToma} inicializada: ${eliminados} registro(s) de conteo eliminados.`,
    };
  }

  /**
   * Portado de TomaFisicaService::cerrarToma (apipos).
   *
   * Corrige apipos (ADR 0004 y 0008):
   * - el cierre va bajo el candado de la toma: dos cierres simultáneos (doble
   *   clic) creaban dos encabezados, el segundo vacío;
   * - el encabezado y la asociación de las líneas van en una transacción;
   * - cada corrección de stock bloquea primero el producto y después sus
   *   existencias, y suma la existencia con un UPDATE atómico;
   * - exige el permiso `cerrar` y un almacén existente.
   */
  async cerrar(entrada: Record<string, unknown>, usuario: UsuarioToma, permiso: PermisoToma) {
    const idAlmacen = phpEnteroDeEntrada(entrada.idalmacen ?? 0);
    if (idAlmacen <= 0) return falla('Debe seleccionar un almacén.');
    const error = await this.verificar(
      idAlmacen,
      permiso,
      'cerrar',
      'No tiene permiso para cerrar la toma física.',
    );
    if (error) return error;
    const toma: TomaEnCurso = { idUsuario: usuario.id, idAlmacen, numeroToma: numeroToma(entrada) };

    return this.transacciones.conBloqueo(this.candado(toma), async () => {
      await this.repositorio.borrarSinCantidad(toma);
      const f = await this.repositorio.totales(toma);
      const totales = {
        contados: phpEntero(f.contados ?? 0),
        total_toma: numero(f.total_toma),
        dif_qty: numero(f.dif_qty),
        costo_total: numero(f.costo_total),
        perdida: numero(f.perdida),
        faltante_valor: numero(f.faltante_valor),
        sobrante_valor: numero(f.sobrante_valor),
      };
      if (totales.contados <= 0) return falla('No hay productos contados en la toma en curso.');

      const crudas = entrada.categorias_arr ?? [];
      const categorias = (
        Array.isArray(crudas)
          ? crudas
          : typeof crudas === 'object'
            ? Object.values(crudas)
            : [crudas]
      )
        .filter((v) => phpEsNumerico(v) && phpEntero(v) > 0)
        .map((v) => phpEntero(v));
      const etiquetas = (await this.repositorio.etiquetasCategorias(categorias)).join(', ');
      const fecha = formatearFechaHora(this.reloj.ahora());

      const { idToma, ref, lineas } = await this.crearEncabezado(toma, {
        categoriasIds: categorias.join(','),
        categorias: etiquetas,
        contados: totales.contados,
        totalToma: totales.total_toma,
        costoTotal: totales.costo_total,
        perdida: totales.perdida,
        fecha,
      });

      const etiqueta = `Correccion de Stock por toma física nro ${ref}`;
      let movimientos = 0;
      const omitidosLote: string[] = [];
      const conError: string[] = [];
      for (const l of await this.repositorio.porAjustar(idToma)) {
        const refProducto = phpString(l.product_ref);
        if (phpEntero(l.tobatch) > 0) {
          omitidosLote.push(refProducto);
          continue;
        }
        const diferencia = numero(l.diferencia);
        try {
          await this.transacciones.ejecutar(async (tx) => {
            await this.movimientos.bloquearProducto(tx, phpEntero(l.idproducto));
            // Faltante (existencia > contado) → salida; sobrante → entrada.
            await this.movimientos.registrar(tx, {
              idUsuario: usuario.id,
              idAlmacen,
              idProducto: phpEntero(l.idproducto),
              cantidad: diferencia > 0 ? -Math.abs(diferencia) : Math.abs(diferencia),
              precio: numero(l.precio_compra),
              etiqueta,
              codigo: ref,
              fecha: formatearFechaHora(this.reloj.ahora()),
              // Corrige apipos: la toma queda como documento del movimiento (como integros), y
              // el kárdex y la grilla de movimientos la muestran como origen.
              origen: { tipo: 'tomafisica', id: idToma },
            });
          });
          movimientos++;
        } catch (e) {
          this.logger.error(
            `Toma ${ref}: no se pudo ajustar el stock de ${refProducto} (${(e as Error).name})`,
          );
          conError.push(refProducto);
        }
      }

      let mensaje = `Toma ${ref} cerrada con ${lineas} producto(s). Movimientos de stock generados: ${movimientos}.`;
      if (omitidosLote.length > 0)
        mensaje += ` Omitidos por requerir lote: ${omitidosLote.length}.`;
      if (conError.length > 0) mensaje += ` Con error: ${conError.length}.`;
      return {
        success: true,
        idToma,
        ref,
        lineas,
        movimientos,
        omitidos_lote: omitidosLote.slice(0, 30),
        mov_errores: conError.slice(0, 30),
        totales,
        message: mensaje,
      };
    });
  }

  /** Encabezado TOMA-0000001 y líneas asociadas, en una transacción (reintenta si choca el consecutivo). */
  private async crearEncabezado(
    toma: TomaEnCurso,
    datos: {
      categoriasIds: string;
      categorias: string;
      contados: number;
      totalToma: number;
      costoTotal: number;
      perdida: number;
      fecha: string;
    },
  ) {
    for (let intento = 0; intento < 3; intento++) {
      try {
        return await this.transacciones.ejecutar(async (tx) => {
          const n = await this.repositorio.siguienteNumero(tx);
          const ref = `TOMA-${String(n).padStart(7, '0')}`;
          const idToma = await this.repositorio.crearEncabezado(tx, { ...datos, ref, toma });
          const lineas = await this.repositorio.asociarLineas(tx, toma, idToma);
          return { idToma, ref, lineas };
        });
      } catch (error) {
        if (!esClaveDuplicada(error)) throw error;
      }
    }
    throw new InternalServerErrorException('No se pudo generar el consecutivo de la toma física.');
  }

  /**
   * Portado de TomaFisicaService::generarPdfToma (apipos): PDF de una toma
   * cerrada. Corrige: exige el permiso `pdf_export`, como el módulo de Dolibarr.
   */
  async pdf(
    idToma: number,
    permiso: PermisoToma,
  ): Promise<
    { success: false; message: string } | { success: true; archivo: string; contenido: Buffer }
  > {
    if (idToma <= 0) return falla('Toma inválida.');
    if (!(await permiso('pdf_export'))) return falla('No tiene permiso para exportar a PDF.');
    const toma = await this.repositorio.encabezadoParaPdf(idToma);
    if (!toma) return falla('Toma no encontrada.');
    const lineas = await this.repositorio.lineasParaPdf(idToma);
    return {
      success: true,
      archivo: `${phpString(toma.ref).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`,
      contenido: await dibujarPdf(toma, lineas),
    };
  }
}

/** PDF A4 vertical con el encabezado y la tabla de la toma (mismo contenido que el de apipos). */
function dibujarPdf(
  toma: Record<string, unknown>,
  lineas: Record<string, unknown>[],
): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const doc = new PDFDocument({ size: 'A4', margin: 28 });
    const partes: Buffer[] = [];
    doc.on('data', (p: Buffer) => partes.push(p));
    doc.on('end', () => resolver(Buffer.concat(partes)));
    doc.on('error', rechazar);

    const ancho = doc.page.width - 56;
    const estado = phpString(toma.estado) || 'cerrado';
    const fechaTexto = phpString(toma.fecha).slice(0, 16);
    const usuario = phpString(toma.nombre) || phpString(toma.login);
    const categorias = mbSubstr(phpString(toma.categorias) || 'Todas', 70);

    const banda = (texto: string, alto: number, fondo: string, color: string, tamano: number) => {
      const y = doc.y;
      doc.rect(28, y, ancho, alto).fill(fondo);
      doc
        .fillColor(color)
        .font('Helvetica-Bold')
        .fontSize(tamano)
        .text(texto, 28, y + (alto - tamano) / 2, {
          width: ancho,
          align: 'center',
        });
      doc.y = y + alto;
    };
    banda(`TOMA FÍSICA — ${phpString(toma.ref)}`, 24, '#1F3B4D', '#FFFFFF', 13);
    banda(
      `Almacén: ${phpString(toma.almacen)} · Toma Nro: ${phpString(toma.numero_toma)} · Categorías: ${categorias}`,
      16,
      '#EFF5F4',
      '#1F3B4D',
      8,
    );
    banda(
      `Usuario: ${usuario} · Fecha: ${fechaTexto} · Estado: ${estado.toUpperCase()}`,
      16,
      '#EFF5F4',
      estado === 'anulado' ? '#B71C1C' : '#2E7D32',
      8,
    );
    doc.y += 6;

    const columnas: { titulo: string; ancho: number; derecha?: boolean }[] = [
      { titulo: 'Ref.', ancho: 60 },
      { titulo: 'Categoría', ancho: 95 },
      { titulo: 'Producto', ancho: 170 },
      { titulo: 'Exist.', ancho: 45, derecha: true },
      { titulo: 'Toma', ancho: 45, derecha: true },
      { titulo: 'Dif.', ancho: 45, derecha: true },
      { titulo: 'Valor', ancho: ancho - 460, derecha: true },
    ];
    const fila = (celdas: string[], encabezado: boolean) => {
      doc.font(encabezado ? 'Helvetica-Bold' : 'Helvetica').fontSize(encabezado ? 8 : 7.5);
      const alto =
        Math.max(...celdas.map((c, i) => doc.heightOfString(c, { width: columnas[i].ancho - 6 }))) +
        6;
      if (doc.y + alto > doc.page.height - 28) doc.addPage();
      const y = doc.y;
      let x = 28;
      celdas.forEach((c, i) => {
        const col = columnas[i];
        if (encabezado) doc.rect(x, y, col.ancho, alto).fill('#3BBFA8');
        doc.rect(x, y, col.ancho, alto).lineWidth(0.5).stroke('#999999');
        doc.fillColor(encabezado ? '#FFFFFF' : '#282828').text(c, x + 3, y + 3, {
          width: col.ancho - 6,
          align: col.derecha ? 'right' : 'left',
        });
        x += col.ancho;
      });
      doc.y = y + alto;
    };
    fila(
      columnas.map((c) => c.titulo),
      true,
    );
    for (const l of lineas) {
      const valor = numero(l.diferencia) * numero(l.precio_compra);
      fila(
        [
          mbSubstr(phpString(l.product_ref), 16),
          mbSubstr(phpString(l.categorias), 40),
          mbSubstr(phpString(l.product_label), 60),
          sinCerosSobrantes(numero(l.existencia)),
          sinCerosSobrantes(numero(l.tomafisica)),
          sinCerosSobrantes(numero(l.diferencia)),
          phpNumberFormat(valor, 0, ',', '.'),
        ],
        false,
      );
    }
    doc.end();
  });
}
