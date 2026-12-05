import { Injectable } from '@nestjs/common';
import {
  diaSiguiente,
  phpString,
  formatearFecha,
  formatearFechaHora,
  phpEntero,
  phpRound,
  Reloj,
} from '@erp/shared';
import { PromocionesRepositorio } from './promociones.repositorio.js';

type Fila = Record<string, unknown>;

/** Promoción ya resuelta para un producto (mapearFilaPromo de apipos). */
export interface Promocion {
  promo_id: number;
  code: unknown;
  description: unknown;
  priority: number;
  discount_type: number;
  discount_type_promotion: number;
  buy_quantity: number;
  discount: number;
  descuentoConIva: boolean;
  pp_rowid: number;
  fk_product: number;
  fk_producto_regalo: number;
  cantidad_compra: number;
  cantidad_regalo: number;
  cantidad_maxima_regalo: number | null;
  tipo: 'general' | 'categoria' | 'exclusiva';
  date_start: unknown;
  date_end: unknown;
}

/** `(float)` de PHP para un valor de la base (número, texto decimal o null). */
export const flotante = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const m = /^[ \t\n\r\v\f]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(v);
    return m ? Number(m[0]) : 0;
  }
  return v === true ? 1 : 0;
};

/**
 * Descuento que el POS aplica sobre el precio CON IVA (descuentoParaPos de
 * apipos): con IVA, tal cual; sin IVA, % / (1 + IVA) o monto × (1 + IVA).
 */
export function descuentoParaPos(
  descuento: number,
  esMonto: boolean,
  conIva: boolean,
  ivaPct: number,
): number {
  if (descuento <= 0 || conIva || ivaPct <= 0) return phpRound(descuento, 6);
  const factor = 1 + ivaPct / 100;
  return phpRound(esMonto ? descuento * factor : descuento / factor, 6);
}

/** Precio con IVA con la promoción comercial (tipo 1), según "Descuento con IVA". */
export function precioConPromocion(
  precioTotal: number,
  promo: Promocion | null,
  precioBase: number | null,
): number {
  if (!promo || promo.discount_type !== 1) return precioTotal;
  const conIva = promo.descuentoConIva || !precioBase || precioBase <= 0;
  if (promo.discount_type_promotion === 3) {
    let monto = promo.discount;
    if (!conIva) monto *= precioTotal / precioBase;
    return phpRound(Math.max(0, precioTotal - monto), 6);
  }
  const descuento = ((conIva ? precioTotal : precioBase) * promo.discount) / 100;
  return phpRound(precioTotal - descuento, 6);
}

function mapearFila(f: Fila, tipo: Promocion['tipo']): Promocion {
  let tipoPromocion = phpEntero(f.discount_type_promotion);
  let descuento = flotante(f.discount);
  // Comercial "monto variable" (4): el monto es por producto; se normaliza a monto fijo (3).
  if (phpEntero(f.discount_type) === 1 && tipoPromocion === 4) {
    tipoPromocion = 3;
    descuento = flotante(f.pp_descuento ?? 0);
  }
  return {
    promo_id: phpEntero(f.promo_id),
    code: f.code,
    description: f.description,
    priority: phpEntero(f.priority),
    discount_type: phpEntero(f.discount_type),
    discount_type_promotion: tipoPromocion,
    buy_quantity: phpEntero(f.buy_quantity),
    discount: descuento,
    descuentoConIva: phpEntero(f.discount_with_tax ?? 1) === 1,
    pp_rowid: phpEntero(f.pp_rowid),
    fk_product: phpEntero(f.fk_product),
    fk_producto_regalo: phpEntero(f.fk_producto_regalo),
    cantidad_compra: phpEntero(f.cantidad_compra),
    cantidad_regalo: phpEntero(f.cantidad_regalo),
    cantidad_maxima_regalo:
      f.cantidad_maxima_regalo !== null && f.cantidad_maxima_regalo !== undefined
        ? phpEntero(f.cantidad_maxima_regalo)
        : null,
    tipo,
    date_start: f.date_start,
    date_end: f.date_end,
  };
}

/** seleccionarPorPrioridad de apipos: entre las de prioridad 1 (o todas), la de mayor promo_id. */
function porPrioridad(promos: Promocion[]): Promocion | null {
  const prioridad1 = promos.filter((p) => p.priority === 1);
  let ganadora: Promocion | null = null;
  for (const p of prioridad1.length > 0 ? prioridad1 : promos) {
    if (ganadora === null || p.promo_id > ganadora.promo_id) ganadora = p;
  }
  return ganadora;
}

/** seleccionarMejorPromo de apipos. */
function mejor(promos: Promocion[]): Promocion | null {
  if (promos.length === 0) return null;
  const porTipo = new Map<number, Promocion[]>();
  for (const p of promos)
    porTipo.set(p.discount_type, [...(porTipo.get(p.discount_type) ?? []), p]);
  if (porTipo.size === 1) return porPrioridad([...porTipo.values()][0]);
  let maximo: Promocion = promos[0];
  for (const p of promos) if (p.promo_id > maximo.promo_id) maximo = p;
  return porPrioridad(porTipo.get(maximo.discount_type)!);
}

function agrupar(promos: Promocion[]): Map<number, Promocion[]> {
  const m = new Map<number, Promocion[]>();
  for (const p of promos) m.set(p.fk_product, [...(m.get(p.fk_product) ?? []), p]);
  return m;
}

/** Promociones de productos del POS (PromocionService de apipos). */
@Injectable()
export class PromocionesService {
  constructor(
    private readonly repositorio: PromocionesRepositorio,
    private readonly reloj: Reloj,
  ) {}

  /** Promoción ganadora de cada producto: exclusiva > categoría > general. */
  async resolverParaProductos(
    ids: number[],
    idCliente: number | null,
  ): Promise<Map<number, Promocion | null>> {
    const resultado = new Map<number, Promocion | null>();
    if (ids.length === 0) return resultado;
    const hoy = formatearFecha(this.reloj.ahora());
    const manana = diaSiguiente(hoy);
    const [generales, categoria, exclusiva] = await Promise.all([
      this.repositorio.generales(ids, hoy, manana),
      idCliente ? this.repositorio.deCategoria(ids, idCliente, hoy, manana) : Promise.resolve([]),
      idCliente ? this.repositorio.exclusivas(ids, idCliente, hoy, manana) : Promise.resolve([]),
    ]);
    const g = agrupar(generales.map((f) => mapearFila(f, 'general')));
    const c = agrupar(categoria.map((f) => mapearFila(f, 'categoria')));
    const e = agrupar(exclusiva.map((f) => mapearFila(f, 'exclusiva')));
    for (const id of ids) {
      resultado.set(id, mejor(e.get(id) ?? []) ?? mejor(c.get(id) ?? []) ?? mejor(g.get(id) ?? []));
    }
    return resultado;
  }

  /**
   * Portado de PromocionService::promocionesEspeciales + el controlador de
   * products/promocionesEspeciales (apipos).
   */
  async especiales(idPromo: number) {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const promos = await this.repositorio.especiales(idPromo > 0 ? idPromo : null, ahora);
    const lista = promos.length === 0 ? [] : await this.formatearEspeciales(promos, ahora);
    return { fechaConsulta: ahora, total: lista.length, promociones: lista };
  }

  private async formatearEspeciales(promos: Fila[], ahora: string) {
    const ids = promos.map((p) => p.rowid);
    const idsNum = ids.map((i) => phpEntero(i));
    const [compra, descuento, clientes, categorias] = await Promise.all([
      this.repositorio.productosCompra(idsNum),
      this.repositorio.productosDescuento(idsNum),
      this.repositorio.clientes(idsNum),
      this.repositorio.categorias(idsNum),
    ]);
    const de = (filas: Fila[], id: number) => filas.filter((f) => phpEntero(f.fk_prom) === id);
    return promos.map((p) => {
      const id = phpEntero(p.rowid);
      const vigente = p.date_end === null || phpString(p.date_end) >= ahora;
      const conIva = phpEntero(p.discount_with_tax ?? 1) === 1;
      const aplicaA = phpEntero(p.applies_to);
      return {
        promo_id: id,
        code: p.code,
        description: p.description,
        priority: phpEntero(p.priority),
        activa: phpEntero(p.status) === 2 && vigente,
        aplicaA,
        clientes: aplicaA === 3 ? de(clientes, id).map((c) => phpEntero(c.fk_soc)) : [],
        categoriasClientes:
          aplicaA === 2 ? de(categorias, id).map((c) => phpEntero(c.fk_category)) : [],
        valorMinimoCompra: flotante(p.min_purchase_value ?? 0),
        cantidadMinimaProductos: phpEntero(p.min_product_qty ?? 0),
        cantidadMaximaProductos: phpEntero(p.max_product_qty ?? 0),
        descuentoConIva: conIva,
        soloPromocion: phpEntero(p.only_promotion) === 1,
        // Igual que apipos: cualquier nivel de precio; los productos con descuento no suman al mínimo
        todosLosPrecios: phpEntero(p.all_price_levels ?? 0) === 1,
        // Niveles de precio con los que aplica ("1,2,3" -> [1,2,3]; vacío -> [1]), igual que apipos
        nivelesPrecio: (() => {
          const v = [
            ...new Set(
              phpString(p.price_levels ?? '')
                .split(',')
                .map((n) => parseInt(n, 10))
                .filter((n) => n > 0),
            ),
          ].sort((a, b) => a - b);
          return v.length ? v : [1];
        })(),
        descuentoNoSumaMinimo: phpEntero(p.discount_not_in_min ?? 0) === 1,
        fechaDesde: p.date_start,
        fechaHasta: p.date_end,
        mensajeTirilla: phpString(p.receipt_message),
        productosCompra: de(compra, id).map((r) => ({
          rowid: phpEntero(r.rowid),
          ref: String(r.ref),
          nombre: String(r.label),
        })),
        productosDescuento: de(descuento, id).map((r) => {
          const esMonto = phpEntero(r.tipo_descuento) === 2;
          const pos = descuentoParaPos(
            flotante(r.descuento),
            esMonto,
            conIva,
            flotante(r.tva_tx ?? 0),
          );
          return {
            rowid: phpEntero(r.rowid),
            ref: String(r.ref),
            nombre: String(r.label),
            tipoDescuento: esMonto ? 'monto' : 'porcentaje',
            descuento: pos,
            descuentoReal: flotante(r.descuento),
            descuentoPromocion: flotante(r.descuento),
            descuentoPos: pos,
            cantidadMaxima: r.cantidad_maxima !== null ? flotante(r.cantidad_maxima) : null,
            // Igual que apipos: cantidad mínima de compra (null = sin mínimo) y si aplica en pack
            cantidadMinima:
              r.cantidad_minima !== null && r.cantidad_minima !== undefined
                ? flotante(r.cantidad_minima)
                : null,
            aplicaPack: phpEntero(r.aplica_pack ?? 0) === 1,
          };
        }),
      };
    });
  }
}
