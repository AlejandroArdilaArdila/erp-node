import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { VentasProductosService } from '@erp/domain/facturacion';
import { type AvisoPos, AvisosPosService } from '@erp/domain/tiempo-real';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  type ProductoParaPos,
  type ProductoRegalo,
  type ProductoRevision,
  type PromocionEstado,
  PromocionesEstadoRepositorio,
} from './promociones-estado.repositorio.js';
import { PASOS_PROMOCION } from './promociones-auditoria.js';
import { PromocionesAuditoriaService } from './promociones-auditoria.service.js';
import { PromocionesWebRepositorio } from './promociones-web.repositorio.js';

/** status de llx_integros_promociones. */
export const EN_EDICION = 1;
export const ACTIVA = 2;
export const SUSPENDIDA = 3;

/** Productos que el aviso PromocionCambiada lleva como máximo (integrospos_wss_productos_promocion). */
const LIMITE_PRODUCTOS_AVISO = 300;

/** Por qué no se puede lanzar: el mensaje y, si aplica, la lista de productos afectados. */
export class PromocionNoLanzable extends HttpException {
  constructor(error: string, detalles: string[] = []) {
    super({ error, ...(detalles.length ? { detalles } : {}) }, HttpStatus.CONFLICT);
  }
}

const D = (v: string | number | null | undefined) => Decimal.desdeTexto(String(v ?? '0'));
const CERO = Decimal.desdeTexto('0');
const UNO = Decimal.desdeTexto('1');
const CIEN = Decimal.desdeTexto('100');
const num = (x: Decimal, decimales: number) => Number(x.redondear(decimales).toString());

/** 'Y-m-d H:i:s' → 'd/m/Y H:i' (fechaPromoLegible de integros). */
export function fechaLegible(f: string | null): string {
  if (!f) return '';
  const [d, h = '00:00'] = f.split(' ');
  const [a, m, dia] = (d ?? '').split('-');
  return `${dia}/${m}/${a} ${h.slice(0, 5)}`;
}

/** "Si hay más de uno: Hay N más en la misma situación." */
const masDeUno = (lista: string[], resto = 'en la misma situación') =>
  lista.length > 1 ? ` Hay ${lista.length - 1} más ${resto}.` : '';

/**
 * Revisión de descuentos de una promoción de descuento (revisarDescuentosPromo de integros):
 * productos de monto variable sin descuento y, con "Validar costo", los que quedan bajo el costo.
 * Montos en pesos redondeados, como los muestra integros.
 */
export function revisarDescuentos(p: PromocionEstado, productos: ProductoRevision[]) {
  const bajoCosto: string[] = [];
  const sinDescuento: string[] = [];
  for (const o of productos) {
    const precio = D(o.precio);
    const factor = UNO.sumar(D(o.iva).dividir(CIEN));
    const descuento =
      p.tipoDescuento === 1
        ? precio.multiplicar(D(p.descuento)).dividir(CIEN)
        : p.tipoDescuento === 3
          ? D(p.descuento)
          : p.tipoDescuento === 4
            ? D(o.descuento)
            : CERO;
    const ahorro =
      p.tipoDescuento === 1
        ? p.descuentoConIva
          ? descuento.multiplicar(factor)
          : descuento
        : p.descuentoConIva
          ? descuento
          : descuento.multiplicar(factor);
    const sinIva = ahorro.dividir(factor);
    if (p.tipoDescuento === 4 && !sinIva.mayorQue(CERO)) {
      sinDescuento.push(`${o.ref} — ${o.nombre}`);
      continue;
    }
    const costo = D(o.costo);
    if (
      p.validarCosto &&
      costo.mayorQue(CERO) &&
      sinIva.mayorQue(CERO) &&
      costo.mayorQue(precio.restar(sinIva))
    ) {
      const pesos = (x: Decimal) => x.redondear(0).toString();
      bajoCosto.push(
        `${o.ref} — ${o.nombre}: precio ${pesos(precio.multiplicar(factor))}, descuento ${pesos(ahorro)}, ` +
          `queda en ${pesos(precio.multiplicar(factor).restar(ahorro))} y cuesta ${pesos(costo.multiplicar(factor))}`,
      );
    }
  }
  return { bajoCosto, sinDescuento };
}

/** Datos que faltan en los productos de regalo (productosRegaloIncompletos de integros). */
export function regalosIncompletos(tipo: number, productos: ProductoRegalo[]): string[] {
  const salida: string[] = [];
  for (const o of productos) {
    const falta: string[] = [];
    if (tipo === 3 && o.cantidadCompra < 1) falta.push('cantidad a comprar');
    if (o.cantidadRegalo < 1) falta.push('cantidad de regalo');
    if (tipo === 3 && o.regalos <= 0) falta.push('productos de regalo');
    if (falta.length) salida.push(`${o.ref} — ${o.nombre}: falta ${falta.join(', ')}`);
  }
  return salida;
}

/**
 * Productos de la promoción como los recibe el POS en PromocionCambiada
 * (integrospos_wss_productos_promocion): descuento sobre el precio con IVA y precio final. Solo en
 * las promociones de descuento y de cantidad con descuento.
 */
export function productosParaPos(p: PromocionEstado, filas: ProductoParaPos[]) {
  if (![1, 2].includes(p.tipo) || (p.tipo === 2 && p.tipoDescuento === 2)) return [];
  const esMonto = p.tipoDescuento === 3 || p.tipoDescuento === 4;
  const salida: Array<Record<string, unknown>> = [];
  for (const o of filas) {
    const desc = p.tipoDescuento === 4 ? D(o.descuento) : D(p.descuento);
    if (!desc.mayorQue(CERO)) continue;
    const iva = D(o.iva);
    const factor = UNO.sumar(iva.dividir(CIEN));
    const descPos =
      p.descuentoConIva || !iva.mayorQue(CERO)
        ? desc
        : esMonto
          ? desc.multiplicar(factor)
          : desc.dividir(factor);
    const conIva = D(o.precioConIva);
    const final = esMonto
      ? conIva.restar(descPos)
      : conIva.multiplicar(UNO.restar(descPos.dividir(CIEN)));
    salida.push({
      idProducto: o.idProducto,
      ref: o.ref,
      porcentajeIva: num(iva, 4),
      tipoDescuento: esMonto ? 'monto' : 'porcentaje',
      descuento: num(descPos, 6),
      descuentoReal: num(desc, 6),
      descuentoPromocion: num(desc, 6),
      precioConIva: num(conIva, 2),
      precioFinal: final.mayorQue(CERO) ? num(final, 2) : 0,
    });
  }
  return salida;
}

/** Agrega una entrada al historial JSON de la promoción (registrarAuditoriaPromo de integros). */
export function agregarAuditoria(
  json: string | null,
  entrada: { fecha: string; fkUser: number; usuario: string; accion: string },
  cambios: Array<{ campo: string; antes: string; despues: string }> = [],
): string {
  let historial: unknown;
  try {
    historial = JSON.parse(json ?? '');
  } catch {
    historial = [];
  }
  const lista = Array.isArray(historial) ? historial : [];
  lista.push({
    fecha: entrada.fecha,
    fk_user: entrada.fkUser,
    usuario: entrada.usuario,
    accion: entrada.accion,
    cambios,
  });
  // json_encode de PHP (sin JSON_UNESCAPED_SLASHES) escapa "/": igual, para no reescribir el historial.
  return JSON.stringify(lista).replaceAll('/', '\\/');
}

/**
 * Lanzar, suspender y eliminar promociones (Ventas › Promociones), como updateStatus y delete-prom
 * de custom/integros/class/api_promociones.class.php, con el mismo aviso a los POS
 * (PromocionCambiada / PromocionEspecialCambiada) y la misma entrada en el historial.
 *
 * Corrige integros:
 *  - la revisión de productos bajo el costo y de regalos incompletos solo existía en el navegador;
 *    aquí la hace la API, así que no se puede saltar;
 *  - los descuentos se comparaban como enteros (un 0,5 % se rechazaba como cero);
 *  - lanzar y suspender exigen el estado correcto (integros aceptaba cualquier cambio) y dos
 *    lanzamientos a la vez no pueden activar el mismo producto en dos promociones (candado);
 *  - eliminar exige que no esté activa y que nadie haya comprado (antes solo lo escondía la
 *    pantalla) y borra también los regalos y los almacenes que integros dejaba huérfanos;
 *  - el aviso sale con la api_key configurada para el socket (AvisosPosService).
 */
@Injectable()
export class PromocionesEstadoService {
  constructor(
    private readonly repositorio: PromocionesEstadoRepositorio,
    private readonly promociones: PromocionesWebRepositorio,
    private readonly ventas: VentasProductosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
    private readonly auditoriaGlobal: PromocionesAuditoriaService,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  async lanzar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const p = await this.transacciones.ejecutarConBloqueo('erp_promociones_estado', async (tx) => {
      const p = await this.exigir(tx, id);
      if (p.status === ACTIVA)
        throw new ConflictException({ error: 'La promoción ya está activa.' });
      if (p.status !== EN_EDICION && p.status !== SUSPENDIDA) {
        throw new ConflictException({
          error: 'Solo se lanzan promociones en edición o suspendidas.',
        });
      }
      await this.validarLanzamiento(tx, p);
      const fotos = await this.auditoriaGlobal.antes(tx, id, ['parametros']);
      await this.repositorio.cambiarEstado(tx, id, ACTIVA, this.auditoria(actor, p, 'Lanzada'));
      await this.auditoriaGlobal.registrar(tx, fotos, actor.id, this.ahora());
      return p;
    });
    this.avisar({ ...p, status: ACTIVA }, 'Promoción lanzada.');
  }

  async suspender(actor: UsuarioAutenticado, id: number): Promise<void> {
    const p = await this.transacciones.ejecutar(async (tx) => {
      const p = await this.exigir(tx, id);
      if (p.status !== ACTIVA)
        throw new ConflictException({ error: 'Solo se suspenden promociones activas.' });
      const fotos = await this.auditoriaGlobal.antes(tx, id, ['parametros']);
      await this.repositorio.cambiarEstado(
        tx,
        id,
        SUSPENDIDA,
        this.auditoria(actor, p, 'Suspendida'),
      );
      await this.auditoriaGlobal.registrar(tx, fotos, actor.id, this.ahora());
      return p;
    });
    this.avisar({ ...p, status: SUSPENDIDA }, 'Promoción suspendida.');
  }

  /**
   * Eliminar: como integros, la auditoría global deja todos los datos de los cuatro pasos pasando
   * a vacío (la fila queda aunque la promoción ya no exista).
   */
  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const entity = actor.entity;
    const actual = await this.repositorio.promocion(this.repositorio.ejecutorLectura(), id);
    if (!actual) throw new NotFoundException({ error: 'La promoción no existe.' });
    if (actual.status === ACTIVA) {
      throw new ConflictException({ error: 'Suspenda la promoción antes de eliminarla.' });
    }
    if ((await this.compradores(entity, id)) > 0) {
      throw new ConflictException({
        error: 'Hay clientes que compraron con esta promoción: no se puede eliminar.',
      });
    }
    const p = await this.transacciones.ejecutar(async (tx) => {
      const p = await this.exigir(tx, id);
      if (p.status === ACTIVA) {
        throw new ConflictException({ error: 'Suspenda la promoción antes de eliminarla.' });
      }
      const fotos = await this.auditoriaGlobal.antes(tx, id, PASOS_PROMOCION);
      await this.repositorio.eliminar(tx, id);
      await this.auditoriaGlobal.registrar(tx, fotos, actor.id, this.ahora());
      return p;
    });
    // integros solo avisa la eliminación de las especiales (las demás no están activas en el POS).
    if (p.tipo === 4) this.avisos.avisar(this.avisoEspecial(p, 'delete'));
  }

  /**
   * Aviso de una promoción creada o editada (savePromotion → integrospos_wss_emit_promocion): se lee
   * ya guardada, después del commit. Mensaje "Promoción actualizada." en los dos casos, como integros.
   */
  async avisarGuardada(id: number, tipo: 'create' | 'modify'): Promise<void> {
    const p = await this.repositorio.promocion(this.repositorio.ejecutorLectura(), id);
    if (p) this.avisar(p, 'Promoción actualizada.', tipo, tipo);
  }

  /** Clientes que compraron con la promoción (mismo cálculo que el listado). */
  private async compradores(entity: number, id: number): Promise<number> {
    const [productos, ventanas] = await Promise.all([
      this.promociones.productosDe([id]),
      this.promociones.ventanas([id]),
    ]);
    const v = ventanas.get(id);
    if (!v) return 0;
    const r = await this.ventas.compradores(
      [{ clave: id, productos: productos.get(id) ?? [], ...v }],
      entity,
    );
    return r.get(id) ?? 0;
  }

  private async exigir(tx: LegacyEjecutor, id: number): Promise<PromocionEstado> {
    const p = await this.repositorio.promocion(tx, id, true);
    if (!p) throw new NotFoundException({ error: 'La promoción no existe.' });
    return p;
  }

  private auditoria(actor: UsuarioAutenticado, p: PromocionEstado, accion: string): string {
    const usuario =
      actor.nombre && actor.nombre !== actor.login
        ? `${actor.nombre} (${actor.login})`
        : actor.login;
    return agregarAuditoria(p.auditoria, {
      fecha: this.ahora(),
      fkUser: actor.id,
      usuario,
      accion,
    });
  }

  /** Validaciones de updateStatus al lanzar, en el mismo orden y con los mismos mensajes. */
  private async validarLanzamiento(tx: LegacyEjecutor, p: PromocionEstado): Promise<void> {
    const r = this.repositorio;
    const falla = (msg: string, detalles: string[] = []) => {
      throw new PromocionNoLanzable(msg, detalles);
    };
    if (!p.fin || p.fin < this.ahora()) {
      falla('La promoción ha expirado y no se puede aplicar a ningún cliente.');
    }
    if (p.aplicaA === 2 && !(await r.tiene(tx, 'integros_promociones_categories', p.id))) {
      falla('Seleccione al menos una categoría de cliente para aplicar la promoción.');
    }
    if (p.aplicaA === 3 && !(await r.tiene(tx, 'integros_promociones_customers', p.id))) {
      falla('Seleccione al menos un cliente al que se le aplicará la promoción.');
    }
    if (
      p.proveedores === 2 &&
      !(await r.tiene(tx, 'integros_promociones_categories_suppliers', p.id))
    ) {
      falla('Seleccione al menos una categoría de proveedor para aplicar la promoción.');
    }
    if (p.proveedores === 3 && !(await r.tiene(tx, 'integros_promociones_suppliers', p.id))) {
      falla('Seleccione al menos un proveedor al que se le aplicará la promoción.');
    }
    // Compra X lleva Y con descuento: el paso 4 solo es obligatorio con "Solo promoción".
    const exigePaso4 = p.tipo !== 4 || p.soloPromocion;
    if (exigePaso4 && !(await r.tiene(tx, 'integros_promociones_products', p.id))) {
      falla(
        p.tipo === 4
          ? 'Con "Solo promoción" debe asignar al menos un producto en el paso 4.'
          : 'Debe asignar al menos un producto a la promoción.',
      );
    }
    const cruce4 = await r.crucesPaso4(tx, p.id);
    if (cruce4.productos.length) await this.fallaCruce(tx, p, cruce4);

    switch (p.tipo) {
      case 1: {
        const productos = await r.productosPaso4(tx, p.id);
        if (p.tipoDescuento === 4) {
          // Monto variable: cada producto con descuento mayor a cero y menor a su precio.
          const malo = productos.find(
            (o) => !D(o.descuento).mayorQue(CERO) || !D(o.precio).mayorQue(D(o.descuento)),
          );
          if (malo)
            falla(
              `El producto (${malo.nombre}) debe tener un descuento mayor a cero y menor a su precio.`,
            );
        } else if (!D(p.descuento).mayorQue(CERO)) {
          falla('Ingrese un porcentaje de descuento válido para la promoción.');
        }
        const { bajoCosto } = revisarDescuentos(p, productos);
        if (bajoCosto.length) {
          falla(
            `${bajoCosto.length} producto(s) quedan por debajo del costo ("Validar costo" está activo). Ajuste el descuento o quítelos.`,
            bajoCosto,
          );
        }
        break;
      }
      case 2:
        if (p.cantidadCompra <= 0)
          falla('Indique la cantidad mínima de compra para activar la promoción.');
        if (!D(p.descuento).mayorQue(CERO)) {
          falla(
            p.tipoDescuento === 1
              ? 'Ingrese un porcentaje de descuento válido para esta promoción.'
              : 'Ingrese cuántos productos se darán como regalo.',
          );
        }
        if (p.tipoDescuento === 2) {
          const inc = regalosIncompletos(2, await r.regalosPaso4(tx, p.id));
          if (inc.length) falla(`${inc.length} producto(s) tienen datos incompletos.`, inc);
        }
        break;
      case 3:
        for (const o of await r.regalosPaso4(tx, p.id)) {
          if (o.regalos <= 0)
            falla(`El producto '${o.nombre}' no tiene asignado un producto de regalo.`);
          if (o.cantidadCompra <= 0)
            falla(`El producto (${o.nombre}) no tiene cantidad de compra válida.`);
          if (o.cantidadRegalo <= 0)
            falla(`El producto (${o.nombre}) no tiene cantidad de regalo válida.`);
        }
        break;
      case 4: {
        if (!D(p.valorMinimoCompra).mayorQue(CERO) && p.cantidadMinimaProductos < 1) {
          falla(
            'Indique el valor mínimo de compra o la cantidad mínima de productos de la promoción.',
          );
        }
        if (!(await r.tiene(tx, 'integros_promociones_products_descuento', p.id))) {
          falla('Asigne al menos un producto con descuento en el paso 5.');
        }
        const sinDesc = await r.paso5SinDescuento(tx, p.id);
        if (sinDesc.length) {
          falla(
            `El producto ${sinDesc[0]} está seleccionado en el paso 5 sin descuento.${masDeUno(sinDesc, 'sin descuento')}`,
            sinDesc,
          );
        }
        const pack = await r.paso5PackSinMinimo(tx, p.id);
        if (pack.length) {
          falla(
            `El producto ${pack[0]} tiene pack y su cantidad mínima (unidades del pack) debe ser mayor a 1.${masDeUno(pack)}`,
            pack,
          );
        }
        const duplicados = await r.enPaso4YPaso5(tx, p.id);
        if (duplicados.length) {
          falla(
            `El producto (${duplicados[0]}) está en el paso 4 y también tiene descuento en el paso 5.`,
          );
        }
        const cruce5 = await r.crucesPaso5(tx, p.id);
        if (cruce5.productos.length) await this.fallaCruce(tx, p, cruce5);
        break;
      }
      default:
        falla('Seleccione un tipo de promoción válida para la promoción.');
    }
  }

  /** Cruce con otra promoción activa: el producto, cuántos más y las dos vigencias. */
  private async fallaCruce(
    tx: LegacyEjecutor,
    p: PromocionEstado,
    cruce: { productos: string[]; idOtra: number },
  ): Promise<never> {
    let detalle = '';
    const otra = await this.repositorio.vigencia(tx, cruce.idOtra);
    if (otra && p.inicio && p.fin && otra.inicio && otra.fin) {
      const desde = p.inicio > otra.inicio ? p.inicio : otra.inicio;
      const hasta = p.fin < otra.fin ? p.fin : otra.fin;
      detalle =
        ` Esta promoción (${p.codigo}): ${fechaLegible(p.inicio)} a ${fechaLegible(p.fin)}.` +
        ` ${otra.codigo}: ${fechaLegible(otra.inicio)} a ${fechaLegible(otra.fin)}.` +
        ` Se cruzan del ${fechaLegible(desde)} al ${fechaLegible(hasta)}. Use fechas que no se crucen o quite el producto.`;
    }
    throw new PromocionNoLanzable(
      `El producto ${cruce.productos[0]} ya está en otra promoción activa con fechas que se cruzan.${masDeUno(cruce.productos)}${detalle}`,
      cruce.productos,
    );
  }

  /** integrospos_wss_emit_promocion: especial (tipo 4) o PromocionCambiada con sus productos. */
  private avisar(
    p: PromocionEstado,
    mensaje: string,
    tipo: 'modify' | 'create' = 'modify',
    especial: 'status' | 'create' | 'modify' = 'status',
  ): void {
    if (p.tipo === 4) {
      this.avisos.avisar(this.avisoEspecial(p, especial));
      return;
    }
    this.avisos.avisar(async (): Promise<AvisoPos> => {
      const base: Record<string, unknown> = {
        type: tipo,
        mensaje,
        rowid: p.id,
        descripcion: p.descripcion,
        code: p.codigo,
        status: p.status,
        discount_type: p.tipo,
        priority: p.prioridad,
        date_start: p.inicio ?? '',
        date_end: p.fin ?? '',
        applies_to: p.aplicaA,
        selected_customers: p.clientes,
        selected_suppliers: p.proveedores,
        buy_quantity: p.cantidadCompra,
        discount_type_promotion: p.tipoDescuento,
        // integrospos manda el descuento de la promoción como entero.
        descuento: Math.trunc(Number(p.descuento)),
        descuentoConIva: p.descuentoConIva,
      };
      const { productos: filas, total } = await this.repositorio.productosParaPos(
        p.id,
        LIMITE_PRODUCTOS_AVISO,
      );
      const productos = productosParaPos(p, filas);
      base.descuentoReal = base.descuento;
      const distintos = new Set(productos.map((x) => String(x.descuento)));
      if (distintos.size === 1) base.descuento = productos[0].descuento;
      base.productos = productos;
      base.productosCompletos = total <= LIMITE_PRODUCTOS_AVISO;
      base.totalProductos = total;
      return { evento: 'PromocionCambiada', tipo, entidad: 'promocion', datos: base };
    });
  }

  /** integrospos_wss_emit_promocion_especial (compra X lleva Y con descuento). */
  private avisoEspecial(
    p: PromocionEstado,
    tipo: 'status' | 'delete' | 'create' | 'modify',
  ): AvisoPos {
    const vigente = !p.fin || p.fin >= this.ahora();
    const mensaje =
      tipo === 'delete'
        ? 'Promoción especial eliminada.'
        : tipo === 'create'
          ? 'Promoción especial creada.'
          : tipo === 'modify'
            ? 'Promoción especial actualizada.'
            : p.status === ACTIVA
              ? 'Promoción especial lanzada.'
              : 'Promoción especial suspendida.';
    return {
      evento: 'PromocionEspecialCambiada',
      tipo,
      entidad: 'promocion',
      datos: {
        type: tipo,
        mensaje,
        promo_id: p.id,
        code: p.codigo,
        descripcion: p.descripcion,
        discount_type: 4,
        status: p.status,
        fechaDesde: p.inicio ?? '',
        fechaHasta: p.fin ?? '',
        activa: tipo !== 'delete' && p.status === ACTIVA && vigente,
      },
    };
  }
}
