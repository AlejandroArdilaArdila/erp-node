import { formatear } from './formato-informe';

/** Resumen de un conjunto de líneas (ResumenMargen de la API). Montos en texto decimal. */
export interface ResumenMargen {
  cantidad: string;
  venta: string;
  ventaConIva: string;
  iva: string;
  costo: string;
  costoUnitario: string;
  lista: string;
  listaUnitario: string;
  descuentoLinea: string;
  descuentoPct: string;
  redondeo: string;
  descuentoGlobal: string;
  precioUnitario: string;
  unitario: {
    descuento: string;
    conDescuento: string;
    redondeo: string;
    iva: string;
    conIva: string;
    descuentoGlobal: string;
  };
  margen: string | null;
  margenSinDescuento: string | null;
  descuentoMaximo: string | null;
  margenMinimo: string | null;
  descuentoMaximoMinimo: string | null;
  notasCredito: number;
  facturas: number;
  facturasConDescuento: number;
  facturasDescuentoTotal: number;
  primera: string | null;
  ultima: string | null;
}

/** Lo que devuelve POST …/explicar ("¿Cómo se calculó?"). */
export interface ExplicacionMargen {
  producto: string;
  cliente: string | null;
  desde: string;
  hasta: string;
  tipo: 'rentabilidad' | 'utilidad';
  etiqueta: string;
  formula: string;
  umbralBajo: string;
  fuente: { clave: string; etiqueta: string; descripcion: string };
  grupo: ResumenMargen | null;
  promedio: ResumenMargen | null;
  peores: Array<{
    idFactura: number;
    factura: string;
    fecha: string;
    notaCredito: boolean;
    cantidad: string;
    precioLista: string;
    descuento: string;
    precioCobrado: string | null;
    costoUnitario: string;
    margen: string | null;
  }>;
}

export type ColorMargen = 'verde' | 'amarillo' | 'rojo' | 'gris';

export const n = (v: string | null | undefined) => Number(v ?? 0);
export const plata = (v: string | null | undefined) =>
  v === null || v === undefined ? '—' : formatear('moneda', v);
export const pct = (v: string | null | undefined) =>
  v === null || v === undefined ? '—' : formatear('porcentaje', v);
/** Valor absoluto de un monto en texto (solo para mostrarlo). */
const sinSigno = (v: string) => v.replace(/^-/, '');

/** Color del encabezado: rojo si se perdió, amarillo por debajo del umbral, gris sin margen. */
export function colorMargen(margen: string | null, umbral: string): ColorMargen {
  if (margen === null) return 'gris';
  if (n(margen) < 0) return 'rojo';
  return n(margen) < n(umbral) ? 'amarillo' : 'verde';
}

/**
 * "Posibles causas" de una rentabilidad nula o baja, de mayor a menor peso en pesos (las de peso 0,
 * al final). Las mismas reglas del modal de Dolibarr (explicarMargen.js).
 */
export function causasMargen(e: ExplicacionMargen): string[] {
  const g = e.grupo;
  const pr = e.promedio;
  if (!g) return [];
  if (g.margen === null) {
    return [
      'El producto no tiene costo cargado en la fuente elegida (ni en las de respaldo), así que la rentabilidad no se puede calcular.',
    ];
  }
  const out: Array<{ peso: number; texto: string }> = [];
  if (n(g.descuentoLinea) > 0) {
    const todo = g.facturasDescuentoTotal > 0 && g.facturasDescuentoTotal === g.facturasConDescuento;
    out.push({
      peso: n(g.descuentoLinea),
      texto:
        `Se aplicó un descuento de ${pct(g.descuentoPct)} (${plata(g.descuentoLinea)})` +
        (n(g.margen) < n(e.umbralBajo)
          ? ' que dejó el precio muy cerca o por debajo del costo'
          : '') +
        '.' +
        (todo ? ' Fue un descuento de toda la factura (todas las líneas con el mismo %).' : ''),
    });
  }
  if (n(g.descuentoGlobal) > 0) {
    out.push({
      peso: n(g.descuentoGlobal),
      texto: `La factura tenía además un descuento global; a este producto le corresponden ${plata(g.descuentoGlobal)}. No está en el precio de la línea, así que la ganancia real fue aún menor.`,
    });
  }
  if (Math.abs(n(g.redondeo)) >= 0.01) {
    out.push({
      peso: Math.abs(n(g.redondeo)),
      texto: `El redondeo del POS ${n(g.redondeo) > 0 ? 'bajó' : 'subió'} el cobro en ${plata(sinSigno(g.redondeo))} frente al precio con descuento.`,
    });
  }
  if (pr && n(g.listaUnitario) < n(pr.listaUnitario) * 0.98) {
    out.push({
      peso: (n(pr.listaUnitario) - n(g.listaUnitario)) * Math.abs(n(g.cantidad)),
      texto: `El precio de lista fue ${plata(g.listaUnitario)}, por debajo del promedio del producto (${plata(pr.listaUnitario)}): pudo usarse otra lista de precios.`,
    });
  }
  if (e.fuente.clave === 'pmp') {
    out.push({
      peso: 0,
      texto:
        'El costo es el PMP actual del producto: si el costo subió después de la venta, ese día la ganancia pudo ser mayor.',
    });
  }
  if (g.notasCredito > 0) {
    out.push({
      peso: 0,
      texto: `Hay ${g.notasCredito} nota(s) crédito o devoluciones en el grupo: restan venta y costo.`,
    });
  }
  return out.sort((a, b) => b.peso - a.peso).map((c) => c.texto);
}

/** Anchos (%) de la barra costo / ganancia / pérdida / descuento, sobre el mayor de los tres montos. */
export function barraMargen(g: ResumenMargen): {
  costo: number;
  ganancia: number;
  perdida: number;
  descuento: number;
} {
  const lista = Math.abs(n(g.lista));
  const venta = Math.abs(n(g.venta));
  const costo = Math.abs(n(g.costo));
  const total = Math.max(lista, costo, venta) || 1;
  const w = (v: number) => (Math.max(0, v) / total) * 100;
  return {
    costo: w(Math.min(costo, venta)),
    ganancia: w(venta - costo),
    perdida: w(costo - venta),
    descuento: w(lista - venta),
  };
}

/** Una cuenta "Venta − Costo = X" y "X ÷ divisor × 100 = %" (montos ya redondeados a 2). */
export function cuenta(venta: string, costo: string, margen: string | null, tipo: ExplicacionMargen['tipo']) {
  const dif = (Math.round((n(venta) - n(costo)) * 100) / 100).toFixed(2);
  const divisor = tipo === 'rentabilidad' ? venta : costo;
  const num = (v: string) => formatear('numero', v);
  return [
    `Venta ${num(venta)} − Costo ${num(costo)} = ${num(dif)}`,
    `${num(dif)} ÷ ${num(divisor)} × 100 = ${pct(margen)}`,
  ];
}
