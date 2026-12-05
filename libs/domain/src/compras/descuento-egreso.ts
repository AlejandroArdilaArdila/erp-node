/**
 * Descuento por pronto pago al pagar una factura de proveedor con comprobante de egreso
 * (integrosMovimientosDescuentoPago de custom/integros/lib/descuento_pago.lib.php con $cliente =
 * false). Función pura: el servicio lee el asiento de la factura y guarda las líneas como líneas
 * contables (movimientos) del egreso.
 *
 *  - Factor = descuento / subtotal sin IVA de la factura.
 *  - CRÉDITO a la cuenta del descuento (INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR) por el descuento.
 *  - IVA y retenciones del asiento de la factura (grupos 4, 6-11) se reversan en ese factor, con la
 *    naturaleza contraria a la de la factura.
 *  - La cuenta por pagar (la primera del grupo 12 con crédito en la factura) cuadra la diferencia:
 *    es lo que el descuento le baja a la deuda (el "ajuste neto").
 *
 * Decisión del usuario (2026-12-05): la factura no se toca (integros, en fourn/paiement.php, le
 * agregaba una línea "Remisse" y le bajaba los totales); sí se reversan IVA y retenciones como
 * integros. Corrige integros: la línea de la cuenta por pagar va amarrada a la factura (detalle =
 * ref, supplier_invoice), así su saldo contable cierra y erp-node la cuenta como pagado.
 */

import { Decimal } from '@erp/shared';

const GRUPOS_IMPUESTO = [4, 6, 7, 8, 9, 10, 11];

/** Saldo de una cuenta en el asiento de la factura (agrupado por cuenta, en orden de aparición). */
export interface CuentaAsientoFactura {
  cuenta: string;
  /** label_compte del asiento. */
  nombre: string;
  grupo: number;
  /** debit − credit. */
  neto: string;
  debito: string;
  credito: string;
}

export interface LineaDescuento {
  cuenta: string;
  detalle: string;
  descripcion: string;
  debito: string;
  credito: string;
  /** La de la cuenta por pagar: amarrada a la factura. */
  amarrada: boolean;
}

export type ResultadoDescuento =
  | { error: string }
  | {
      lineas: LineaDescuento[];
      /** Cuenta por pagar que cuadra (la que el descuento salda). */
      cuentaPorPagar: string;
      /** Lo que el descuento le baja a la deuda (débito a la cuenta por pagar). */
      ajuste: string;
    };

const pesosPhp = (v: Decimal) => {
  const [ent = '0', dec = ''] = v.redondear(2).toString().split('.');
  return `$${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec.padEnd(2, '0')}`;
};

export function lineasDescuentoProveedor(e: {
  ref: string;
  /** total_ht de la factura. */
  subtotal: string;
  /** Antes de IVA. */
  descuento: string;
  cuentaDescuento: string;
  asiento: CuentaAsientoFactura[];
}): ResultadoDescuento {
  const descuento = Decimal.desdeTexto(e.descuento).redondear(2);
  const subtotal = Decimal.desdeTexto(e.subtotal).absoluto();
  if (!subtotal.mayorQue(Decimal.CERO)) {
    return { error: 'La factura no tiene subtotal para calcular el descuento.' };
  }
  if (descuento.mayorQue(subtotal.sumar(Decimal.desdeTexto('0.01')))) {
    return { error: `El descuento es mayor que el subtotal de la factura ${e.ref}.` };
  }
  if (e.asiento.length === 0) {
    return {
      error: `La factura ${e.ref} no está contabilizada: no se puede calcular el descuento.`,
    };
  }
  let cartera: CuentaAsientoFactura | null = null;
  const impuestos: CuentaAsientoFactura[] = [];
  for (const c of e.asiento) {
    if (c.grupo === 12) {
      if (cartera === null && Decimal.desdeTexto(c.credito).mayorQue(Decimal.CERO)) cartera = c;
      continue;
    }
    if (
      !Decimal.desdeTexto('0.005').mayorQue(Decimal.desdeTexto(c.neto).absoluto()) &&
      GRUPOS_IMPUESTO.includes(c.grupo)
    ) {
      impuestos.push(c);
    }
  }
  if (cartera === null) {
    return { error: `No se encontró la cuenta por pagar en el asiento de la factura ${e.ref}.` };
  }

  const base = pesosPhp(descuento);
  const lineas: LineaDescuento[] = [
    {
      cuenta: e.cuentaDescuento,
      detalle: `Descuento ${e.ref}`,
      descripcion: `Descuento sobre la factura ${e.ref}`,
      debito: '0',
      credito: descuento.toString(),
      amarrada: false,
    },
  ];
  let debitos = Decimal.CERO;
  let creditos = descuento;
  for (const c of impuestos) {
    const neto = Decimal.desdeTexto(c.neto);
    const valor = neto.absoluto().multiplicar(descuento).dividir(subtotal).redondear(2);
    if (!valor.mayorQue(Decimal.CERO)) continue;
    const debito = Decimal.CERO.mayorQue(neto); // contraria a la factura
    lineas.push({
      cuenta: c.cuenta,
      detalle: `${c.nombre.trim()} - Base: ${base}`,
      descripcion: 'Ajuste por descuento',
      debito: debito ? valor.toString() : '0',
      credito: debito ? '0' : valor.toString(),
      amarrada: false,
    });
    if (debito) debitos = debitos.sumar(valor);
    else creditos = creditos.sumar(valor);
  }
  const ajuste = creditos.restar(debitos).redondear(2);
  if (!ajuste.mayorQue(Decimal.CERO)) {
    return { error: `El descuento no le baja la deuda a la factura ${e.ref}.` };
  }
  lineas.push({
    cuenta: cartera.cuenta,
    detalle: e.ref,
    descripcion: 'Ajuste neto por descuento',
    debito: ajuste.toString(),
    credito: '0',
    amarrada: true,
  });
  return { lineas, cuentaPorPagar: cartera.cuenta, ajuste: ajuste.toString() };
}
