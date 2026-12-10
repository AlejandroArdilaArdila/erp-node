import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { precioLineaNueva, revisarPrecioMinimo, valoresLinea } from '@erp/domain/facturacion';
import { dolConcatDesc } from '@erp/dolibarr';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { PedidosEdicionService } from './pedidos-edicion.service.js';
import {
  type LineaPedidoGuardar,
  type ProductoLineaPedido,
  PedidosLineasRepositorio,
} from './pedidos-lineas.repositorio.js';
import type { TienePermisoPedido } from './pedidos-web.service.js';

const MAX_LINEAS = 500;
const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
const CIEN = Decimal.desdeTexto('100');
const UNO = Decimal.desdeTexto('1');

const decimal = (nombre: string, { maximo }: { maximo?: number } = {}) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => DECIMAL.test(v), `${nombre}: número inválido`)
    .refine(
      (v) =>
        maximo === undefined || !Decimal.desdeTexto(v).mayorQue(Decimal.desdeTexto(String(maximo))),
      `${nombre}: máximo ${maximo}`,
    );

const camposLinea = {
  cantidad: decimal('Cantidad'),
  /** Sin precio: el de venta del producto (al agregar) o el de la línea (al cambiar). */
  precio: decimal('Precio').nullish(),
  precioIncluyeIva: z.boolean().optional(),
  descuento: decimal('Descuento', { maximo: 100 }).nullish(),
  /** Descuento en pesos sin IVA sobre el total de la línea (remise_type 1 de integros). */
  descuentoMonto: decimal('Descuento').nullish(),
  iva: decimal('IVA', { maximo: 100 }).nullish(),
  descripcion: z.string().max(65000, 'Descripción: máximo 65000 caracteres').nullish(),
};
const esquemaLinea = z
  .object({ idProducto: z.number({ error: 'Elija el producto' }).int().positive(), ...camposLinea })
  .strict();
const esquemaEditarLinea = z
  .object({ ...camposLinea, cantidad: camposLinea.cantidad.optional() })
  .strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
  }
  return r.data;
}

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());
/** dol_htmlcleanlastbr: sin los <br> ni espacios del final. */
const sinBrFinal = (t: string) => t.replace(/(<br\s*\/?>|&nbsp;|\s)+$/gi, '');
/** price2num($x, 'MS'): la cantidad sin ceros sobrantes. */
const cantidadTexto = (v: string) => Decimal.desdeTexto(v).redondear(5).toString();

/** Texto decimal → entero escalado a 10^escala (los textos de Decimal: sin exponente). */
function escalado(v: string, escala: number): bigint {
  const negativo = v.startsWith('-');
  const [e = '0', d = ''] = (negativo ? v.slice(1) : v).split('.');
  const r = BigInt(e + d.padEnd(escala, '0').slice(0, escala));
  return negativo ? -r : r;
}

/**
 * % del descuento en pesos sin IVA sobre precio × cantidad (integros: remise / (pu_ht × qty) × 100,
 * con los 10 decimales de price2num; Decimal solo lleva 8). Sin total, sin descuento.
 */
export function descuentoDeMontoPedido(monto: string, precioSinIva: Decimal, cantidad: string) {
  const base = precioSinIva.multiplicar(Decimal.desdeTexto(cantidad));
  if (!base.mayorQue(Decimal.CERO)) return '0';
  const num = escalado(Decimal.desdeTexto(monto).toString(), 8) * 100n * 10n ** 11n;
  const den = escalado(base.toString(), 8);
  const r = (num / den + 5n) / 10n; // 10 decimales, redondeo hacia arriba en la mitad
  const t = r.toString().padStart(11, '0');
  const texto = `${t.slice(0, -10)}.${t.slice(-10)}`.replace(/\.?0+$/, '');
  return texto === '' ? '0' : texto;
}

/**
 * Agregar, cambiar y quitar productos de un pedido en borrador, como la ficha de integros
 * (custom/integros/src/commande/card.php: addline, updateline y confirm_deleteline sobre
 * Commande de Dolibarr 24), con el descuento en % o en pesos (tipo_descuento / monto_descuento),
 * la revisión del stock al agregar y la auditoría de integros («línea agregada / editada /
 * eliminada»).
 *
 * Corrige integros: la revisión del precio mínimo al agregar no tenía en cuenta el descuento (el
 * formulario no manda remise_percent), y al cambiar una línea a precio con IVA el descuento en
 * pesos se perdía (lo calculaba sobre el precio sin IVA vacío).
 */
@Injectable()
export class PedidosLineasService {
  constructor(
    private readonly repositorio: PedidosLineasRepositorio,
    private readonly edicion: PedidosEdicionService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async buscarProductos(actor: UsuarioAutenticado, q: unknown, tiene: TienePermisoPedido) {
    this.exigirCrear(actor, tiene);
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (texto.length < 2) return [];
    return this.repositorio.buscarProductos(texto, actor.entity);
  }

  async agregarLinea(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoPedido,
  ): Promise<{ idLinea: number }> {
    this.exigirCrear(actor, tiene);
    const l = validar(esquemaLinea, entrada);
    await this.edicion.exigirVisible(actor, id, tiene);
    const cfg = await this.config();
    if (activa(cfg.get('MAIN_MODULE_PRECIOS')) && activa(cfg.get('PRECIOS_VENTA_POR_ALMACEN'))) {
      throw new ConflictException({
        error:
          'Con precios de venta por almacén, los productos del pedido se agregan en el ERP actual.',
      });
    }
    if (Decimal.desdeTexto(cfg.get('PRECIOS_REDONDEO_TTC_MARGEN') || '0').mayorQue(Decimal.CERO)) {
      throw new ConflictException({
        error:
          'Con el margen de redondeo de precios con IVA, los productos del pedido se agregan en el ERP actual.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.editable(tx, id, actor, cfg);
      const extras = await this.repositorio.extrasDeLinea(tx, actor.entity);
      if ((await this.repositorio.lineas(tx, id, extras)).length >= MAX_LINEAS) {
        throw new ConflictException({ error: `El pedido ya tiene ${MAX_LINEAS} líneas.` });
      }
      const prod = await this.repositorio.producto(tx, l.idProducto, actor.entity);
      if (!prod) throw new BadRequestException({ error: 'El producto no existe.' });
      if (!prod.seVende) throw new BadRequestException({ error: `${prod.ref} no está en venta.` });
      const iva = l.iva ?? Decimal.desdeTexto(prod.iva).toString();
      const precio = precioLineaNueva(prod, {
        precio: l.precio ?? null,
        incluyeIva: !!l.precioIncluyeIva,
        iva,
      });
      const d = this.descuento(l, precio.sinIva, l.cantidad, cfg);
      if (this.respetaMinimo(actor, tiene, cfg)) {
        const error = revisarPrecioMinimo(prod, {
          ...precio,
          descuento: Decimal.desdeTexto(d.porcentaje),
        });
        if (error) throw new BadRequestException({ error });
      }
      this.exigirStock(prod, l.cantidad, cfg);
      const valores = valoresLinea({
        cantidad: l.cantidad,
        precio: precio.base === 'HT' ? precio.sinIva : precio.conIva,
        base: precio.base,
        descuento: d.porcentaje,
        iva,
      });
      const antes = await this.edicion.fotoEnTx(tx, id, actor.entity);
      const idLinea = await this.repositorio.insertarLinea(tx, id, {
        ...this.guardar(valores, precio.sinIva),
        // El % con los 10 decimales de price2num (Decimal lleva 8).
        descuento: d.porcentaje,
        // Corrección de redondeo de integros: el precio sin IVA con todos sus decimales.
        precioSinIva: precio.sinIva.toString(),
        // addline no deja la línea como opción aunque la cantidad sea 0.
        codigoEspecial: 0,
        idProducto: prod.id,
        tipo: prod.tipo,
        descripcion: this.descripcionNueva(prod, l.descripcion ?? '', cfg),
        unidad: prod.unidad,
        moneda: (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
      });
      await this.repositorio.guardarDescuento(tx, idLinea, extras, d);
      await this.repositorio.guardarTotales(tx, id);
      await this.edicion.auditarEnTx(tx, actor, p, antes, ahora);
      return { idLinea };
    });
  }

  /**
   * action=updateline: cantidad, precio (sin IVA, o con IVA si se digita así), descuento, IVA y
   * descripción. Sin descuento nuevo conserva el de la línea (el monto en pesos se vuelve a
   * convertir a % con la cantidad y el precio nuevos). Cantidad 0: la línea queda como opción.
   */
  async editarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    entrada: unknown,
    tiene: TienePermisoPedido,
  ): Promise<{ ok: true }> {
    this.exigirCrear(actor, tiene);
    const e = validar(esquemaEditarLinea, entrada);
    await this.edicion.exigirVisible(actor, id, tiene);
    const cfg = await this.config();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.editable(tx, id, actor, cfg);
      const extras = await this.repositorio.extrasDeLinea(tx, actor.entity);
      const actual = (await this.repositorio.lineas(tx, id, extras)).find((x) => x.id === idLinea);
      if (!actual) throw new NotFoundException({ error: 'La línea no existe.' });
      const iva = e.iva ?? Decimal.desdeTexto(actual.iva).toString();
      const cantidad = e.cantidad ?? cantidadTexto(actual.cantidad);
      const conIva = e.precio !== null && e.precio !== undefined && !!e.precioIncluyeIva;
      const base: 'HT' | 'TTC' = conIva ? 'TTC' : 'HT';
      const pu = Decimal.desdeTexto(e.precio ?? actual.precioSinIva);
      const factor = UNO.sumar(Decimal.desdeTexto(iva).dividir(CIEN));
      const sinIva = base === 'HT' ? pu : pu.dividir(factor);
      const d =
        e.descuento !== undefined || e.descuentoMonto !== undefined
          ? this.descuento(e, sinIva, cantidad, cfg)
          : actual.tipoDescuento === 1
            ? this.descuento({ descuentoMonto: actual.montoDescuento }, sinIva, cantidad, cfg)
            : this.descuento({ descuento: actual.descuento }, sinIva, cantidad, cfg);
      if (actual.idProducto && this.respetaMinimo(actor, tiene, cfg)) {
        const prod = await this.repositorio.producto(tx, actual.idProducto, actor.entity);
        const error = prod
          ? revisarPrecioMinimo(prod, {
              sinIva,
              conIva: base === 'TTC' ? pu : pu.multiplicar(factor),
              base,
              descuento: Decimal.desdeTexto(d.porcentaje),
            })
          : null;
        if (error) throw new BadRequestException({ error });
      }
      const maximo = await this.repositorio.cantidadPreorden(tx, idLinea);
      if (
        maximo !== null &&
        Decimal.desdeTexto(cantidad).mayorQue(
          Decimal.desdeTexto(maximo).sumar(Decimal.desdeTexto('0.0001')),
        )
      ) {
        throw new BadRequestException({
          error: `No se puede modificar la cantidad porque esta línea proviene de pre-orden(es): la cantidad máxima permitida es ${cantidadTexto(maximo)}.`,
        });
      }
      const valores = valoresLinea({ cantidad, precio: pu, base, descuento: d.porcentaje, iva });
      const antes = await this.edicion.fotoEnTx(tx, id, actor.entity);
      await this.repositorio.actualizarLinea(tx, id, idLinea, {
        ...this.guardar(valores, Decimal.desdeTexto(valores.precioSinIva)),
        descuento: d.porcentaje,
        // updateline guarda el precio sin IVA a 5 decimales (price2num 'MU').
        precioSinIva: Decimal.desdeTexto(valores.precioSinIva).redondear(5).toString(),
        codigoEspecial: Decimal.desdeTexto(cantidad).mayorQue(Decimal.CERO) ? 0 : 3,
        idProducto: actual.idProducto,
        tipo: actual.tipo,
        descripcion:
          e.descripcion !== undefined && e.descripcion !== null
            ? sinBrFinal(e.descripcion)
            : actual.descripcion,
        unidad: actual.unidad,
        moneda: '',
      });
      await this.repositorio.guardarDescuento(tx, idLinea, extras, d);
      await this.repositorio.guardarTotales(tx, id);
      await this.edicion.auditarEnTx(tx, actor, p, antes, ahora);
      return { ok: true as const };
    });
  }

  async borrarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    tiene: TienePermisoPedido,
  ): Promise<{ ok: true }> {
    this.exigirCrear(actor, tiene);
    await this.edicion.exigirVisible(actor, id, tiene);
    const cfg = await this.config();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.editable(tx, id, actor, cfg);
      const antes = await this.edicion.fotoEnTx(tx, id, actor.entity);
      if (!(await this.repositorio.borrarLinea(tx, id, idLinea))) {
        throw new NotFoundException({ error: 'La línea no existe.' });
      }
      await this.repositorio.renumerarLineas(tx, id);
      await this.repositorio.guardarTotales(tx, id);
      await this.edicion.auditarEnTx(tx, actor, p, antes, ahora);
      return { ok: true as const };
    });
  }

  // ── Ayudantes ───────────────────────────────────────────────────────────────────────────

  private config() {
    return this.constantes.valores([
      'MAIN_MONNAIE',
      'PRODUIT_AUTOFILL_DESC',
      'MAIN_NO_CONCAT_DESCRIPTION',
      'MAIN_PRODUCT_DISABLE_CUSTOMCOUNTRYCODE',
      'MAIN_MODULE_STOCK',
      'STOCK_ALLOW_NEGATIVE_TRANSFER',
      'STOCK_MUST_BE_ENOUGH_FOR_ORDER',
      'MAIN_MODULE_PRECIOS',
      'PRECIOS_VENTA_POR_ALMACEN',
      'PRECIOS_REDONDEO_REGLAS_ACTIVO',
      'PRECIOS_REDONDEO_TTC_MARGEN',
      'MAIN_USE_ADVANCED_PERMS',
    ]);
  }

  /** Borrador, sin facturas vinculadas y en la moneda de la empresa (Commande::addline…). */
  private async editable(
    tx: LegacyTx,
    id: number,
    actor: UsuarioAutenticado,
    cfg: Map<string, string>,
  ) {
    const p = await this.edicion.bloquearEnTx(tx, id, actor.entity);
    if (p.estado !== 0) {
      throw new ConflictException({
        error: `El pedido ${p.ref} no está en borrador: sus productos ya no se pueden cambiar.`,
      });
    }
    if ((await this.edicion.facturasVinculadasEnTx(tx, id)) > 0) {
      throw new ConflictException({
        error: `El pedido ${p.ref} tiene facturas vinculadas: sus productos no se pueden cambiar.`,
      });
    }
    const moneda = (await this.repositorio.moneda(tx, id)) ?? '';
    const empresa = (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';
    if (moneda !== '' && moneda !== empresa) {
      throw new ConflictException({
        error: `El pedido ${p.ref} está en ${moneda}: sus productos se cambian en el ERP actual.`,
      });
    }
    return p;
  }

  /** % del descuento y lo que se guarda en tipo_descuento / monto_descuento. */
  private descuento(
    l: { descuento?: string | null; descuentoMonto?: string | null },
    precioSinIva: Decimal,
    cantidad: string,
    cfg: Map<string, string>,
  ): { porcentaje: string; tipo: number; monto: string } {
    const r =
      l.descuentoMonto !== null && l.descuentoMonto !== undefined
        ? {
            porcentaje: descuentoDeMontoPedido(l.descuentoMonto, precioSinIva, cantidad),
            tipo: 1,
            monto: Decimal.desdeTexto(l.descuentoMonto).toString(),
          }
        : {
            porcentaje: l.descuento ? Decimal.desdeTexto(l.descuento).toString() : '0',
            tipo: 0,
            monto: '0',
          };
    // Las reglas de redondeo de Precios ajustan el % de las líneas con descuento: sin portar.
    if (
      activa(cfg.get('MAIN_MODULE_PRECIOS')) &&
      activa(cfg.get('PRECIOS_REDONDEO_REGLAS_ACTIVO')) &&
      Decimal.desdeTexto(r.porcentaje).mayorQue(Decimal.CERO)
    ) {
      throw new ConflictException({
        error:
          'Con las reglas de redondeo de precios activas, las líneas con descuento se manejan en el ERP actual.',
      });
    }
    return r;
  }

  /** usermustrespectpricemin: sin permisos avanzados, siempre. */
  private respetaMinimo(
    actor: UsuarioAutenticado,
    tiene: TienePermisoPedido,
    cfg: Map<string, string>,
  ): boolean {
    if (!activa(cfg.get('MAIN_USE_ADVANCED_PERMS'))) return true;
    return !(actor.admin || tiene('produit.ignore_price_min_advance'));
  }

  /** Revisión de integros al agregar: productos (no servicios) con el stock de todas las bodegas. */
  private exigirStock(prod: ProductoLineaPedido, cantidad: string, cfg: Map<string, string>) {
    if (!activa(cfg.get('MAIN_MODULE_STOCK')) || prod.tipo !== 0) return;
    if (
      activa(cfg.get('STOCK_ALLOW_NEGATIVE_TRANSFER')) &&
      !activa(cfg.get('STOCK_MUST_BE_ENOUGH_FOR_ORDER'))
    ) {
      return;
    }
    const stock = Decimal.desdeTexto(prod.stock);
    if (Decimal.desdeTexto(cantidad).mayorQue(stock)) {
      throw new BadRequestException({
        error: `El stock no es suficiente para el producto ${prod.ref}. (Disponible: ${cantidadTexto(prod.stock)}, Cantidad pedida: ${cantidadTexto(cantidad)})`,
      });
    }
  }

  private guardar(
    v: ReturnType<typeof valoresLinea>,
    sinIva: Decimal,
  ): Pick<
    LineaPedidoGuardar,
    | 'cantidad'
    | 'iva'
    | 'descuento'
    | 'precioSinIva'
    | 'precioMoneda'
    | 'totalSinIva'
    | 'totalIva'
    | 'totalConIva'
  > {
    return {
      cantidad: v.cantidad,
      iva: v.iva,
      descuento: v.descuento,
      precioSinIva: v.precioSinIva,
      precioMoneda: sinIva.redondear(5).toString(),
      totalSinIva: v.totalSinIva,
      totalIva: v.totalIva,
      totalConIva: v.totalConIva,
    };
  }

  /** Descripción de la línea nueva: la del producto + la digitada (+ código aduanero/país). */
  private descripcionNueva(
    p: ProductoLineaPedido,
    digitada: string,
    cfg: Map<string, string>,
  ): string {
    let propia = digitada;
    if (propia === p.descripcion && activa(cfg.get('PRODUIT_AUTOFILL_DESC'))) propia = '';
    let desc =
      propia !== '' && activa(cfg.get('MAIN_NO_CONCAT_DESCRIPTION'))
        ? propia
        : dolConcatDesc(p.descripcion, propia);
    if (
      !activa(cfg.get('MAIN_PRODUCT_DISABLE_CUSTOMCOUNTRYCODE')) &&
      (p.codigoAduanero || p.pais)
    ) {
      const partes = [
        p.codigoAduanero ? `CustomCode: ${p.codigoAduanero}` : '',
        p.pais ? `País de origen: ${p.pais}` : '',
      ].filter((x) => x);
      desc = dolConcatDesc(desc, `(${partes.join(' - ')})`);
    }
    return sinBrFinal(desc);
  }

  private exigirCrear(actor: UsuarioAutenticado, tiene: TienePermisoPedido) {
    if (!actor.admin && !tiene('commande.creer')) {
      throw new ForbiddenException({ error: 'No tiene permiso para modificar pedidos.' });
    }
  }
}
