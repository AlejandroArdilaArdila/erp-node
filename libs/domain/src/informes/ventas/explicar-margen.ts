import { BadRequestException } from '@nestjs/common';
import { Decimal } from '@erp/shared';
import type { TipoMargen } from '../costos/costos-sql.js';
import type {
  DatosExplicacion,
  LineaExplicacion,
  SumasExplicacion,
} from './explicar-margen.repositorio.js';

/** Resumen de un conjunto de líneas, como el `$resumen` de informesExplicarMargen. Montos en texto. */
export interface ResumenMargen {
  cantidad: string;
  /** Venta sin IVA (lo cobrado). */
  venta: string;
  ventaConIva: string;
  iva: string;
  costo: string;
  costoUnitario: string;
  /** Precio de lista sin IVA (subprice × cantidad) y por unidad. */
  lista: string;
  listaUnitario: string;
  descuentoLinea: string;
  /** % del descuento de línea sobre la lista. */
  descuentoPct: string;
  /** Lista − descuento − venta: lo que bajó (o subió) el redondeo del POS. */
  redondeo: string;
  /** Parte del descuento global de las facturas que le toca al producto. */
  descuentoGlobal: string;
  precioUnitario: string;
  /** Por unidad, para "Lo que se vendió": descuento, lista − descuento, redondeo, IVA, total con IVA y descuento global. */
  unitario: {
    descuento: string;
    conDescuento: string;
    redondeo: string;
    iva: string;
    conIva: string;
    descuentoGlobal: string;
  };
  /** Con la fórmula de la empresa; null si no aplica (divisor 0). */
  margen: string | null;
  margenSinDescuento: string | null;
  /** % de descuento sobre la lista con el que todavía no se pierde. */
  descuentoMaximo: string | null;
  /** PRECIOS_MARGEN_MINIMO (si está) y el descuento máximo para mantenerlo. */
  margenMinimo: string | null;
  descuentoMaximoMinimo: string | null;
  notasCredito: number;
  facturas: number;
  facturasConDescuento: number;
  facturasDescuentoTotal: number;
  primera: string | null;
  ultima: string | null;
}

export interface ExplicacionMargen {
  producto: string;
  cliente: string | null;
  desde: string;
  hasta: string;
  tipo: TipoMargen;
  /** "Rentabilidad (sobre venta)" / "Utilidad (sobre costo)". */
  etiqueta: string;
  formula: string;
  /** INFORMES_MARGEN_UMBRAL_BAJO: por debajo, la rentabilidad se marca como baja. */
  umbralBajo: string;
  fuente: { clave: string; etiqueta: string; descripcion: string };
  grupo: ResumenMargen | null;
  promedio: ResumenMargen | null;
  peores: LineaExplicacion[];
}

const d = (v: string) => Decimal.desdeTexto(v);
const CIEN = d('100');
const dos = (v: Decimal) => v.redondear(2).toString();
const cero = (v: Decimal) => v.toString() === '0';

/** margenPct: (venta − costo) ÷ divisor × 100 con 2 decimales; null si el divisor es 0. */
export function margenPct(venta: Decimal, costo: Decimal, tipo: TipoMargen): string | null {
  const divisor = tipo === 'rentabilidad' ? venta : costo;
  return cero(divisor) ? null : dos(venta.restar(costo).dividir(divisor).multiplicar(CIEN));
}

/** precioDesdeMargen: precio (misma base que el costo) para lograr el margen %. null si no hay. */
export function precioDesdeMargen(
  costo: Decimal,
  margen: Decimal,
  tipo: TipoMargen,
): Decimal | null {
  if (!costo.mayorQue(Decimal.CERO)) return null;
  if (tipo === 'rentabilidad') {
    return CIEN.mayorQue(margen) ? costo.dividir(d('1').restar(margen.dividir(CIEN))) : null;
  }
  return costo.multiplicar(d('1').sumar(margen.dividir(CIEN)));
}

export const etiquetaMargen = (tipo: TipoMargen) =>
  tipo === 'rentabilidad' ? 'Rentabilidad (sobre venta)' : 'Utilidad (sobre costo)';
export const formulaMargen = (tipo: TipoMargen) =>
  tipo === 'rentabilidad' ? '(Venta − Costo) ÷ Venta × 100' : '(Venta − Costo) ÷ Costo × 100';

function resumen(
  s: SumasExplicacion | null,
  tipo: TipoMargen,
  margenMinimo: Decimal | null,
): ResumenMargen | null {
  if (!s) return null;
  const qty = d(s.cantidad);
  const venta = d(s.venta);
  const costo = d(s.costo);
  const lista = d(s.lista);
  const descL = d(s.descuentoLinea);
  const costoU = costo.dividir(qty);
  const listaU = lista.dividir(qty);
  const descMax = (margen: Decimal): string | null => {
    const precio = precioDesdeMargen(costoU, margen, tipo);
    return precio !== null && listaU.mayorQue(Decimal.CERO)
      ? dos(d('1').restar(precio.dividir(listaU)).multiplicar(CIEN))
      : null;
  };
  return {
    cantidad: s.cantidad,
    venta: dos(venta),
    ventaConIva: dos(d(s.ventaConIva)),
    iva: dos(d(s.ventaConIva).restar(venta)),
    costo: dos(costo),
    costoUnitario: dos(costoU),
    lista: dos(lista),
    listaUnitario: dos(listaU),
    descuentoLinea: dos(descL),
    descuentoPct: cero(lista) ? '0' : dos(descL.dividir(lista).multiplicar(CIEN)),
    redondeo: dos(lista.restar(descL).restar(venta)),
    descuentoGlobal: dos(d(s.descuentoGlobal)),
    precioUnitario: dos(venta.dividir(qty)),
    unitario: {
      descuento: dos(descL.dividir(qty)),
      conDescuento: dos(lista.restar(descL).dividir(qty)),
      redondeo: dos(lista.restar(descL).restar(venta).dividir(qty)),
      iva: dos(d(s.ventaConIva).restar(venta).dividir(qty)),
      conIva: dos(d(s.ventaConIva).dividir(qty)),
      descuentoGlobal: dos(d(s.descuentoGlobal).dividir(qty)),
    },
    margen: margenPct(venta, costo, tipo),
    margenSinDescuento: margenPct(lista, costo, tipo),
    descuentoMaximo: descMax(Decimal.CERO),
    margenMinimo: margenMinimo ? margenMinimo.toString() : null,
    descuentoMaximoMinimo: margenMinimo ? descMax(margenMinimo) : null,
    notasCredito: s.notasCredito,
    facturas: s.facturas,
    facturasConDescuento: s.facturasConDescuento,
    facturasDescuentoTotal: s.facturasDescuentoTotal,
    primera: s.primera,
    ultima: s.ultima,
  };
}

/** Número de una constante (getDolGlobalString + (float)); vacío o inválido → el valor por defecto. */
function numeroConstante(v: string | undefined, porDefecto: string): Decimal {
  return Decimal.desdeValorPhp(v === undefined || v === '' ? porDefecto : v);
}

/**
 * Arma la explicación (lo que informesExplicarMargen devuelve) con los datos de la consulta, la
 * fuente del costo y las constantes PRECIOS_MARGEN_MINIMO e INFORMES_MARGEN_UMBRAL_BAJO.
 */
export function armarExplicacion(
  datos: DatosExplicacion,
  o: {
    desde: string;
    hasta: string;
    tipo: TipoMargen;
    fuente: { clave: string; etiqueta: string; descripcion: string };
    constantes: Map<string, string>;
  },
): ExplicacionMargen {
  const minimo = numeroConstante(o.constantes.get('PRECIOS_MARGEN_MINIMO'), '0');
  const margenMinimo = minimo.mayorQue(Decimal.CERO) ? minimo : null;
  // Producto por cuenta de terceros: su costo sale del % de participación, no de la fuente.
  let fuente = o.fuente;
  if (datos.participacion !== null) {
    const pct = d(datos.participacion).redondear(2).toString().replace('.', ',');
    fuente = {
      clave: 'participacion',
      etiqueta: `Participación del almacén: ${pct} % de la venta`,
      descripcion: `Producto vendido por cuenta de terceros (campo "% para el almacén" de la ficha). No tiene costo propio: el costo de cada línea es su venta sin IVA menos el ${pct} % que queda para el almacén, sin importar la fuente de costo elegida en el informe.`,
    };
  }
  return {
    producto: datos.grupo?.producto ?? '',
    cliente: datos.grupo?.cliente ?? null,
    desde: o.desde,
    hasta: o.hasta,
    tipo: o.tipo,
    etiqueta: etiquetaMargen(o.tipo),
    formula: formulaMargen(o.tipo),
    umbralBajo: numeroConstante(o.constantes.get('INFORMES_MARGEN_UMBRAL_BAJO'), '2').toString(),
    fuente,
    grupo: resumen(datos.grupo, o.tipo, margenMinimo),
    promedio: resumen(datos.promedio, o.tipo, margenMinimo),
    peores: datos.peores,
  };
}

/** Id positivo de la petición del "¿Cómo se calculó?"; si no, 400 con `error`. */
export function idExplicacion(v: unknown, error: string): number {
  if (typeof v === 'number' && Number.isInteger(v) && v > 0) return v;
  throw new BadRequestException({ error });
}
