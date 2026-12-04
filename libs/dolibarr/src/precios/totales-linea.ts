import { Decimal } from '@erp/shared';

/** Base del precio digitado: sin IVA ('HT') o con IVA ('TTC'), como en Dolibarr. */
export type BasePrecio = 'HT' | 'TTC';

export interface EntradaTotalesLinea {
  cantidad: Decimal;
  /** Precio unitario en la base indicada. */
  precio: Decimal;
  /** Descuento de la línea en %. */
  descuento: Decimal;
  /** Tasa de IVA en %. */
  iva: Decimal;
  base: BasePrecio;
}

export interface TotalesLinea {
  totalSinIva: Decimal;
  totalIva: Decimal;
  totalConIva: Decimal;
  precioSinIva: Decimal;
  precioConIva: Decimal;
}

/** MAIN_MAX_DECIMALS_TOT y MAIN_MAX_DECIMALS_UNIT por defecto de Dolibarr. */
const DECIMALES_TOTAL = 2;
const DECIMALES_UNITARIO = 5;
const CIEN = Decimal.desdeTexto('100');
const UNO = Decimal.desdeTexto('1');

/**
 * calcul_price_total de Dolibarr (core/lib/price.lib.php) para una línea sin impuestos locales
 * (Colombia), sin IVA NPR, sin avance de situación y en la moneda de la empresa (tasa 1), con
 * los decimales por defecto (totales 2, unitarios 5). Aritmética decimal exacta en vez de float.
 *
 * Base HT: total sin IVA = redondear(precio × cantidad × (1 − desc%), 2);
 *          total con IVA = redondear(precio × cantidad × (1 − desc%) × (1 + IVA%), 2);
 *          IVA = total con IVA − total sin IVA.
 * Base TTC: igual partiendo del total con IVA y dividiendo por (1 + IVA%).
 */
export function calcularTotalesLinea(e: EntradaTotalesLinea): TotalesLinea {
  const factorIva = UNO.sumar(e.iva.dividir(CIEN));
  const total = e.precio.multiplicar(e.cantidad).multiplicar(UNO.restar(e.descuento.dividir(CIEN)));
  if (e.base === 'HT') {
    const totalSinIva = total.redondear(DECIMALES_TOTAL);
    const totalConIva = total.multiplicar(factorIva).redondear(DECIMALES_TOTAL);
    return {
      totalSinIva,
      totalIva: totalConIva.restar(totalSinIva),
      totalConIva,
      precioSinIva: e.precio.redondear(DECIMALES_UNITARIO),
      precioConIva: e.precio.multiplicar(factorIva).redondear(DECIMALES_UNITARIO),
    };
  }
  const totalConIva = total.redondear(DECIMALES_TOTAL);
  const totalSinIva = total.dividir(factorIva).redondear(DECIMALES_TOTAL);
  return {
    totalSinIva,
    totalIva: totalConIva.restar(totalSinIva),
    totalConIva,
    precioSinIva: e.precio.dividir(factorIva).redondear(DECIMALES_UNITARIO),
    precioConIva: e.precio.redondear(DECIMALES_UNITARIO),
  };
}
