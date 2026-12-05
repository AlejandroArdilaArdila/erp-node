/**
 * Cálculos de una línea de factura de proveedor que integros hace en la ficha
 * (custom/integros/fourn/card.php, acciones addline y updateline) además de calcul_price_total.
 */

/**
 * price2num($float) de Dolibarr sin redondeo: hasta 10 decimales (sprintf('%10.10F') de la parte
 * decimal), sin ceros de sobra.
 */
export function price2numFloat(x: number): string {
  const fraccion = Math.abs(x - Math.trunc(x))
    .toFixed(10)
    .replace(/0+$/, '');
  return x.toFixed(Math.max(0, fraccion.length - 2));
}

/**
 * Ajuste de addline para un producto: si el precio con IVA (y con el descuento) queda a menos de
 * 0,006 de un peso entero (o del margen PRECIOS_REDONDEO_TTC_MARGEN con descuento), el precio sin
 * IVA se recalcula desde ese entero con precisión completa, para que el total con IVA dé exacto.
 * Devuelve el precio ajustado o null si no cambia.
 */
export function precioAjustadoATtcEntero(
  precio: string,
  iva: string,
  descuento: string,
  margen: number,
): string | null {
  const pu = Number(precio);
  const tasa = Number(iva);
  const dto = Number(descuento);
  const factor = dto > 0 && dto < 100 ? 1 - dto / 100 : null;
  const ttc = pu * (1 + tasa / 100);
  const conDto = factor !== null ? ttc * factor : ttc;
  const entero = Math.round(conDto);
  const tolerancia = factor !== null ? Math.max(0.006, margen) : 0.006;
  if (!(entero > 0 && Math.abs(conDto - entero) < tolerancia)) return null;
  const ajustado = price2numFloat((factor !== null ? entero / factor : entero) / (1 + tasa / 100));
  return Number(ajustado) !== Number(price2numFloat(pu)) ? ajustado : null;
}

/**
 * Heurística de updateline (solo con PRECIOS_REDONDEO_TTC_MARGEN > 0): si el precio con IVA y
 * descuento queda a menos del margen de un entero, el precio sin IVA se toma de ese entero.
 */
export function precioEditadoATtcEntero(
  precio: string,
  iva: string,
  descuento: string,
  margen: number,
): string {
  const pu = Number(precio);
  if (!(margen > 0 && pu > 0)) return precio;
  const dto = Number(descuento);
  const factor = dto > 0 && dto < 100 ? 1 - dto / 100 : null;
  const tasa = Number(iva);
  const conDto = factor !== null ? pu * (1 + tasa / 100) * factor : pu * (1 + tasa / 100);
  const entero = Math.round(conDto);
  if (!(entero > 0 && Math.abs(conDto - entero) <= margen)) return precio;
  return price2numFloat((factor !== null ? entero / factor : entero) / (1 + tasa / 100));
}

/** IVA del producto y de su plantilla contable (validarIvaProductoPlantilla). */
export interface IvaPlantilla {
  ref: string;
  /** IVA de la ficha del producto (%). */
  ivaProducto: string;
  /** IVA de la cuenta de IVA (grupo 4) de la plantilla para el documento y contribuyente (fracción). */
  ivaCuenta: string | null;
  /** Mayor IVA > 0 de cualquier fila de la plantilla (fracción), o null si no es gravada. */
  ivaGravada: string | null;
  /** Nombre de la clasificación tributaria del proveedor. */
  clasificacion: string;
}

const r4 = (x: number) => Math.round(x * 10000) / 10000;

/** validarIvaProductoPlantilla: null si el IVA de la línea va con la plantilla, o el mensaje. */
export function errorIvaPlantilla(p: IvaPlantilla, ivaLinea: string): string | null {
  const iva = Number(ivaLinea);
  if (p.ivaCuenta === null) {
    if (Math.abs(iva) < 0.01) {
      const gravada = p.ivaGravada === null ? null : r4(Number(p.ivaGravada) * 100);
      const ficha = r4(Number(p.ivaProducto));
      if (gravada !== null && Math.abs(ficha - gravada) > 0.01) {
        return `El producto [${p.ref}] tiene IVA ${ficha}% pero su plantilla contable es de ${gravada}%. Corrija el IVA del producto o asígnele una plantilla de exentos/excluidos.`;
      }
      return null;
    }
    return `El producto [${p.ref}] no tiene una plantilla contable asignada, o su plantilla no tiene configurada una cuenta de IVA para este tipo de documento y el tipo de contribuyente del tercero (${p.clasificacion}). Configure la plantilla contable del producto antes de agregarlo.`;
  }
  const plantilla = r4(Number(p.ivaCuenta) * 100);
  const linea = r4(iva);
  if (Math.abs(plantilla - linea) > 0.01) {
    return `El producto [${p.ref}] tiene un IVA (${linea}%) que no coincide con el IVA de la cuenta contable de su plantilla para el tipo de contribuyente ${p.clasificacion} (${plantilla}%). Corrija el IVA de la línea o la plantilla contable del producto antes de agregarlo.`;
  }
  return null;
}
