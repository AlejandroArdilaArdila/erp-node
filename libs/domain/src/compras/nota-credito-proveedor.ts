import { Decimal } from '@erp/shared';

/**
 * Notas crédito de proveedor (FactureFournisseur tipo 2): lo que falta por acreditar de cada línea
 * de la factura de origen (integrosAnularFacturaFournLineasRestantes de integros,
 * custom/integros/lib/anular_abandonar_factura_fourn.lib.php).
 *
 * Una línea de la factura se reconoce en sus notas por el producto o, si es libre, por la
 * descripción y el precio sin IVA a 2 decimales (en valor absoluto: en la nota es negativo). Lo
 * acreditado de una clave se reparte entre las líneas de la factura en su orden.
 *
 * Corrige integros: cuentan también las notas en borrador (integros solo las validadas, y además
 * solo lo revisaba al anular: "Crear nota crédito" copiaba la factura completa aunque ya estuviera
 * acreditada, y varias notas podían sumar más que la factura).
 */

export interface LineaOrigen {
  id: number;
  idProducto: number | null;
  descripcion: string;
  /** pu_ht. */
  precio: string;
  cantidad: string;
  /** product_type (9: título o subtotal, no se acredita). */
  tipo: number;
}

export interface LineaNota {
  idProducto: number | null;
  descripcion: string;
  precio: string;
  cantidad: string;
}

export function claveLineaNota(l: {
  idProducto: number | null;
  descripcion: string;
  precio: string;
}) {
  return l.idProducto
    ? `p${l.idProducto}`
    : `d${l.descripcion.trim()}|${Decimal.desdeTexto(l.precio).absoluto().redondear(2).toString()}`;
}

/** Lo acreditado por clave: suma de las cantidades de las líneas de las notas. */
export function acreditadoPorClave(lineas: LineaNota[]): Map<string, Decimal> {
  const r = new Map<string, Decimal>();
  for (const l of lineas) {
    const k = claveLineaNota(l);
    r.set(k, (r.get(k) ?? Decimal.CERO).sumar(Decimal.desdeTexto(l.cantidad).absoluto()));
  }
  return r;
}

/** Por línea de la factura (sin títulos): la cantidad que aún se puede acreditar. */
export function restantePorLinea(
  origen: LineaOrigen[],
  acreditado: Map<string, Decimal>,
): Map<number, Decimal> {
  const queda = new Map(acreditado);
  const r = new Map<number, Decimal>();
  for (const l of origen) {
    if (l.tipo === 9) continue;
    const k = claveLineaNota(l);
    const cantidad = Decimal.desdeTexto(l.cantidad);
    const ya = queda.get(k) ?? Decimal.CERO;
    const usa = ya.mayorQue(cantidad) ? cantidad : ya;
    queda.set(k, ya.restar(usa));
    r.set(l.id, cantidad.restar(usa));
  }
  return r;
}

/**
 * Las líneas de una nota que pasan lo que queda por acreditar de la factura: por clave, la cantidad
 * de la nota contra lo que la factura tiene de esa clave menos lo de las demás notas. Las claves
 * que la factura no tiene no se limitan (integros deja agregar cualquier producto a la nota).
 */
export function excesosNota(
  origen: LineaOrigen[],
  otras: Map<string, Decimal>,
  nota: LineaNota[],
): Array<{ descripcion: string; disponible: Decimal; pedido: Decimal }> {
  const enFactura = new Map<string, Decimal>();
  for (const l of origen) {
    if (l.tipo === 9) continue;
    const k = claveLineaNota(l);
    enFactura.set(k, (enFactura.get(k) ?? Decimal.CERO).sumar(Decimal.desdeTexto(l.cantidad)));
  }
  const pedido = acreditadoPorClave(nota);
  const r: Array<{ descripcion: string; disponible: Decimal; pedido: Decimal }> = [];
  for (const [k, cantidad] of pedido) {
    const total = enFactura.get(k);
    if (total === undefined) continue;
    let disponible = total.restar(otras.get(k) ?? Decimal.CERO);
    if (Decimal.CERO.mayorQue(disponible)) disponible = Decimal.CERO;
    if (cantidad.mayorQue(disponible)) {
      const l = nota.find((x) => claveLineaNota(x) === k)!;
      r.push({ descripcion: l.descripcion, disponible, pedido: cantidad });
    }
  }
  return r;
}

/**
 * El tope de una nota crédito con factura de origen: por producto (o línea libre) no más de lo que
 * la factura tiene menos lo de sus otras notas, y en total no más que su total sin IVA menos las
 * otras notas. null si cabe, o el mensaje.
 */
export function errorTopeNota(
  origen: LineaOrigen[],
  otras: Array<LineaNota & { totalSinIva: string }>,
  nota: Array<LineaNota & { totalSinIva: string }>,
  totalOrigen: string,
): string | null {
  const [exceso] = excesosNota(origen, acreditadoPorClave(otras), nota);
  if (exceso) {
    return `${exceso.descripcion}: la factura solo tiene ${exceso.disponible.toString()} por acreditar y la nota lleva ${exceso.pedido.toString()}.`;
  }
  const suma = (xs: Array<{ totalSinIva: string }>) =>
    xs.reduce((a, x) => a.sumar(Decimal.desdeValorPhp(x.totalSinIva).absoluto()), Decimal.CERO);
  const disponible = Decimal.desdeValorPhp(totalOrigen).restar(suma(otras)).redondear(2);
  const total = suma(nota).redondear(2);
  return total.mayorQue(disponible)
    ? `La nota crédito ($ ${total.toString()} sin IVA) pasa lo que queda por acreditar de la factura ($ ${disponible.toString()}).`
    : null;
}

/** dol_print_date(…, 'dayhour') en es_CO: dd/mm/aaaa hh:mm AM|PM (de "AAAA-MM-DD HH:MM:SS"). */
export function fechaHoraDolibarr(f: string): string {
  const h = Number(f.slice(11, 13));
  return `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)} ${String(h % 12 || 12).padStart(2, '0')}:${f.slice(14, 16)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** price() de Dolibarr en es_CO: miles con punto, decimales con coma solo si los hay. */
export function precioDolibarr(v: string): string {
  const d = Decimal.desdeTexto(v).redondear(2);
  const negativo = Decimal.CERO.mayorQue(d);
  const [ent = '0', dec = '00'] = d.absoluto().toString().split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimales = dec.padEnd(2, '0');
  return `${negativo ? '-' : ''}${miles}${decimales === '00' ? '' : `,${decimales}`}`;
}
