import { Decimal } from '@erp/shared';

const CIEN = Decimal.desdeTexto('100');

/** Tarifa de un proveedor (llx_product_fournisseur_price). Precio y descuento: texto decimal. */
export interface TarifaProveedor {
  idProducto: number;
  idProveedor: number;
  proveedor: string;
  precio: string;
  descuento: string;
  cantidadMinima: string;
}

/** Última línea de factura de proveedor de un producto (validada o pagada). */
export interface FacturadoProveedor {
  idProducto: number;
  idProveedor: number;
  proveedor: string;
  precio: string;
  descuento: string;
  fecha: string;
}

/** Precio de un producto con un proveedor: el último facturado o, si nunca facturó, su tarifa. */
export interface PrecioProveedor {
  idProveedor: number;
  proveedor: string;
  /** Neto sin IVA (con el descuento aplicado), 2 decimales. */
  precio: string;
  fuente: 'factura' | 'tarifa';
  /** Fecha de la factura ('Y-m-d'); null en una tarifa. */
  fecha: string | null;
  /** Cantidad mínima de la tarifa del proveedor (si tiene). */
  cantidadMinima: string | null;
}

export interface PrecioCompraOrden {
  /** El de este proveedor (null: no tiene tarifa ni facturas del producto). */
  propio: PrecioProveedor | null;
  /** Los demás proveedores, del más barato al más caro. */
  otros: PrecioProveedor[];
  /** El más alto de los otros (lo que se usa si el proveedor no tiene precio). */
  masAltoOtros: string | null;
  /** Precio que lleva la línea si no se negocia otro; null: no hay ninguno. */
  porDefecto: string | null;
  fuente: 'factura' | 'tarifa' | 'otros' | null;
}

const neto = (precio: string, descuento: string): Decimal => {
  const p = Decimal.desdeValorPhp(precio);
  const d = Decimal.desdeValorPhp(descuento);
  return p.restar(p.multiplicar(d).dividir(CIEN)).redondear(2);
};
const mayor = (a: string, b: string) => Decimal.desdeTexto(a).mayorQue(Decimal.desdeTexto(b));

/**
 * Precio por proveedor de un producto: el de su última factura (lo que de verdad cobró) y, si no
 * le ha facturado, el de su tarifa de menor cantidad mínima.
 */
export function preciosPorProveedor(
  tarifas: TarifaProveedor[],
  facturados: FacturadoProveedor[],
): PrecioProveedor[] {
  const porProveedor = new Map<number, PrecioProveedor>();
  const minimas = new Map<number, string>();
  for (const t of tarifas) {
    const actual = minimas.get(t.idProveedor);
    if (actual === undefined || mayor(actual, t.cantidadMinima)) {
      minimas.set(t.idProveedor, t.cantidadMinima);
      porProveedor.set(t.idProveedor, {
        idProveedor: t.idProveedor,
        proveedor: t.proveedor,
        precio: neto(t.precio, t.descuento).toString(),
        fuente: 'tarifa',
        fecha: null,
        cantidadMinima: Decimal.desdeValorPhp(t.cantidadMinima).toString(),
      });
    }
  }
  for (const f of facturados) {
    porProveedor.set(f.idProveedor, {
      idProveedor: f.idProveedor,
      proveedor: f.proveedor,
      precio: neto(f.precio, f.descuento).toString(),
      fuente: 'factura',
      fecha: f.fecha,
      cantidadMinima: minimas.get(f.idProveedor) ?? null,
    });
  }
  return [...porProveedor.values()];
}

/** Precio de compra para la orden de `idProveedor` y la referencia de los demás. */
export function precioCompraOrden(
  idProveedor: number,
  lista: PrecioProveedor[],
): PrecioCompraOrden {
  const propio = lista.find((p) => p.idProveedor === idProveedor) ?? null;
  const otros = lista
    .filter((p) => p.idProveedor !== idProveedor)
    .sort((a, b) =>
      mayor(a.precio, b.precio)
        ? 1
        : mayor(b.precio, a.precio)
          ? -1
          : a.idProveedor - b.idProveedor,
    );
  const masAltoOtros = otros.length ? otros[otros.length - 1].precio : null;
  if (propio) {
    return { propio, otros, masAltoOtros, porDefecto: propio.precio, fuente: propio.fuente };
  }
  return {
    propio: null,
    otros,
    masAltoOtros,
    porDefecto: masAltoOtros,
    fuente: masAltoOtros === null ? null : 'otros',
  };
}

/**
 * Margen % con un precio de compra neto, como compras sugeridas (PRECIOS_TIPO_MARGEN): sobre la
 * venta (rentabilidad) o sobre el costo (utilidad). Venta y costo sin IVA; costo + especiales.
 */
export function margenCompra(
  ventaSinIva: string,
  compra: string,
  especiales: string,
  tipo: 'rentabilidad' | 'utilidad',
): string | null {
  const venta = Decimal.desdeTexto(ventaSinIva);
  const costo = Decimal.desdeTexto(compra).sumar(Decimal.desdeTexto(especiales));
  const base = tipo === 'rentabilidad' ? venta : costo;
  if (!base.mayorQue(Decimal.CERO) || !Decimal.desdeTexto(compra).mayorQue(Decimal.CERO)) {
    return null;
  }
  return venta.restar(costo).multiplicar(CIEN).dividir(base).redondear(2).toString();
}
