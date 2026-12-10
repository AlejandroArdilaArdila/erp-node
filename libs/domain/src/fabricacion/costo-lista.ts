import { Decimal } from '@erp/shared';

/*
 * Costo de una lista de materiales: port de Bom::calculateCosts del ERP clásico
 * (bom/class/bom.class.php) con aritmética decimal exacta en vez de float. Función pura: los datos
 * (productos, precios de proveedor, unidades, puestos, sublistas) llegan ya leídos.
 *
 * Reglas (las del PHP):
 *  - Costo unitario de la línea: cost_price del producto si no es NULL, si no el PMP; si ese valor
 *    es 0 (o NULL), el menor precio de proveedor activo con su descuento
 *    (ProductFournisseur::find_min_price_product_fournisseur); sin precios de proveedor, 0. Ojo: un
 *    cost_price en 0 (no NULL) salta el PMP y va directo al proveedor, como el PHP.
 *  - Producto (fk_product_type 0): total = costo × cantidad / eficiencia. Con sublista
 *    (fk_bom_child), total = costo unitario de la sublista (calculado igual, recursivo) × cantidad /
 *    eficiencia.
 *  - Servicio (cualquier otro tipo): horas = cantidad × escala de la unidad / 3600. Con el módulo de
 *    puestos activo y puesto en la línea: total = horas × (tarifa operario + tarifa máquina). Si no:
 *    con duración del servicio (número + unidad, p. ej. 8h), total = horas / horas del servicio ×
 *    costo; sin duración, total = cantidad × costo. La eficiencia no cuenta en los servicios.
 *  - Total de la lista redondeado a MAIN_MAX_DECIMALS_TOT; unitario = total / cantidad de la lista
 *    redondeado a MAIN_MAX_DECIMALS_UNIT (cantidad negativa: total × cantidad; cero: 0).
 *
 * Corrige Dolibarr (docs/product-manager.md, docs/pendientes-equipo.md), cada caso con aviso en la
 * línea en vez de un resultado sin sentido o un cálculo cortado:
 *  - Línea de servicio sin unidad: el PHP toma la escala de la PRIMERA fila de llx_c_units (la
 *    tonelada, escala 3); aquí no tiene horas (0). Con unidad que no es de tiempo (gramos, piezas…)
 *    el PHP usa su escala como segundos (los gramos, escala −3, dan costo negativo); aquí tampoco
 *    tiene horas.
 *  - Puesto o sublista que no existe: el PHP corta el cálculo (deja el total a medias y el unitario
 *    en 0); aquí la línea vale 0 y se siguen calculando las demás.
 *  - Producto que no existe: el PHP lo trata con el tipo del producto de la línea anterior; aquí es
 *    un producto (costo 0 o precio de proveedor).
 *  - Sublistas en ciclo (A usa B y B usa A): el PHP se repite sin fin; aquí la línea vale 0.
 *  - Eficiencia 0: el PHP falla (división por cero); aquí la línea vale 0.
 */

export interface ProductoParaCosto {
  /** fk_product_type: 0 producto; cualquier otro valor se calcula como servicio. */
  tipo: number;
  /** cost_price; null = NULL (entonces cuenta el PMP). */
  precioCosto: Decimal | null;
  pmp: Decimal | null;
  /** duration del servicio ('8h', '30mn'…); vacío o sin número = sin duración. */
  duracion: string | null;
}

export interface UnidadParaCosto {
  /** scale de llx_c_units (en las de tiempo, segundos por unidad). */
  escala: number | null;
  /** unit_type de llx_c_units ('time', 'weight'…). */
  tipo: string | null;
}

export interface PuestoParaCosto {
  tarifaOperario: Decimal | null;
  tarifaMaquina: Decimal | null;
}

export interface LineaParaCosto {
  id: number;
  /** null: el producto no existe. */
  producto: ProductoParaCosto | null;
  /** Menor precio de proveedor activo con descuento; null si no tiene precios de proveedor. */
  precioProveedor: Decimal | null;
  cantidad: Decimal;
  eficiencia: Decimal;
  idUnidad: number | null;
  /** null: sin unidad o la unidad no existe. */
  unidad: UnidadParaCosto | null;
  idSublista: number | null;
  idPuesto: number | null;
  /** null: sin puesto o el puesto no existe. */
  puesto: PuestoParaCosto | null;
}

export interface ListaParaCosto {
  id: number;
  /** Cantidad que produce la lista (qty). */
  cantidad: Decimal;
  lineas: LineaParaCosto[];
}

export interface OpcionesCosto {
  /** MAIN_MAX_DECIMALS_UNIT. */
  decimalesUnitario: number;
  /** MAIN_MAX_DECIMALS_TOT. */
  decimalesTotal: number;
  /** Módulo de puestos de trabajo activo (MAIN_MODULE_WORKSTATION). */
  puestosActivos: boolean;
  /** Listas hijas por id (las de fk_bom_child, a cualquier profundidad). */
  sublistas: ReadonlyMap<number, ListaParaCosto>;
}

export type OrigenCosto = 'precioCosto' | 'pmp' | 'proveedor' | 'sinCosto';
export type CalculoLinea = 'producto' | 'sublista' | 'puesto' | 'duracion' | 'cantidad';
export type AvisoCosto =
  | 'productoNoEncontrado'
  | 'sublistaNoEncontrada'
  | 'sublistaCiclica'
  | 'sinUnidad'
  | 'unidadNoEsDeTiempo'
  | 'puestoNoEncontrado'
  | 'eficienciaCero';

export interface CostoLinea {
  id: number;
  /** Costo unitario del producto de la línea (el de la grilla del ERP clásico). */
  costoUnitario: Decimal;
  origen: OrigenCosto;
  /** Costo de la línea, sin redondear (8 decimales). */
  costoTotal: Decimal;
  calculo: CalculoLinea;
  /** Solo servicios: horas de la línea (cantidad × escala de la unidad / 3600). */
  horas: Decimal | null;
  /** Solo líneas con sublista: costo unitario de la sublista. */
  costoSublista: Decimal | null;
  avisos: AvisoCosto[];
}

export interface CostoLista {
  /** Redondeado a MAIN_MAX_DECIMALS_TOT. */
  costoTotal: Decimal;
  /** Redondeado a MAIN_MAX_DECIMALS_UNIT. */
  costoUnitario: Decimal;
  lineas: CostoLinea[];
}

const CERO = Decimal.CERO;
const SEGUNDOS_HORA = Decimal.desdeTexto('3600');

/**
 * Horas de una duración como fracción (numerador / denominador), convertDurationtoHour del PHP con
 * la expresión de Bom::calculateCosts (`^(\d+)([a-z]+)$`). null = sin duración (0 horas).
 */
function horasDeDuracion(duracion: string | null): { num: Decimal; den: Decimal } | null {
  const m = /^(\d+)([a-z]+)$/.exec(duracion ?? '');
  if (!m) return null;
  const v = Decimal.desdeTexto(m[1]);
  const d = (t: string) => Decimal.desdeTexto(t);
  const uno = d('1');
  const frac: Record<string, { num: Decimal; den: Decimal }> = {
    s: { num: v, den: d('3600') },
    i: { num: v, den: d('60') },
    mn: { num: v, den: d('60') },
    min: { num: v, den: d('60') },
    h: { num: v, den: uno },
    d: { num: v.multiplicar(d('24')), den: uno },
    w: { num: v.multiplicar(d('168')), den: uno },
    m: { num: v.multiplicar(d('730.484')), den: uno },
    y: { num: v.multiplicar(d('8760')), den: uno },
  };
  const f = frac[m[2]];
  return f && f.num.mayorQue(CERO) ? f : null;
}

/** Menor precio de proveedor con descuento (unitprice × (1 − remise_percent / 100)). */
export function precioMinimoProveedor(
  precios: ReadonlyArray<{ unitario: Decimal; descuento: Decimal | null }>,
): Decimal | null {
  let min: Decimal | null = null;
  const cien = Decimal.desdeTexto('100');
  for (const p of precios) {
    const conDescuento = p.unitario.multiplicar(cien.restar(p.descuento ?? CERO)).dividir(cien);
    if (min === null || min.mayorQue(conDescuento)) min = conDescuento;
  }
  return min;
}

const esCero = (d: Decimal) => !d.mayorQue(CERO) && !CERO.mayorQue(d);

function costoUnitarioLinea(l: LineaParaCosto): { costo: Decimal; origen: OrigenCosto } {
  // Producto que no existe: el PHP deja cost_price en 0 antes del fetch (no NULL).
  const propio = !l.producto
    ? { costo: CERO, origen: 'precioCosto' as const }
    : l.producto.precioCosto !== null
      ? { costo: l.producto.precioCosto, origen: 'precioCosto' as const }
      : { costo: l.producto.pmp ?? CERO, origen: 'pmp' as const };
  if (!esCero(propio.costo)) return propio;
  if (l.precioProveedor !== null) return { costo: l.precioProveedor, origen: 'proveedor' };
  return { costo: CERO, origen: 'sinCosto' };
}

/** Costo de la lista y de cada línea (Bom::calculateCosts). */
export function calcularCostoLista(lista: ListaParaCosto, opciones: OpcionesCosto): CostoLista {
  return calcular(lista, opciones, new Set([lista.id]), new Map());
}

function calcular(
  lista: ListaParaCosto,
  o: OpcionesCosto,
  enCamino: ReadonlySet<number>,
  memo: Map<number, Decimal>,
): CostoLista {
  let suma = CERO;
  const lineas = lista.lineas.map((l): CostoLinea => {
    const { costo, origen } = costoUnitarioLinea(l);
    const avisos: AvisoCosto[] = l.producto ? [] : ['productoNoEncontrado'];
    const base = { id: l.id, costoUnitario: costo, origen, avisos };
    let r: CostoLinea;
    if ((l.producto?.tipo ?? 0) === 0) {
      r = lineaProducto(l, costo, o, enCamino, memo, base);
    } else {
      r = lineaServicio(l, costo, o, base);
    }
    suma = suma.sumar(r.costoTotal);
    return r;
  });
  const costoTotal = suma.redondear(o.decimalesTotal);
  const cantidad = lista.cantidad;
  const costoUnitario = cantidad.mayorQue(CERO)
    ? costoTotal.dividir(cantidad).redondear(o.decimalesUnitario)
    : CERO.mayorQue(cantidad)
      ? costoTotal.multiplicar(cantidad).redondear(o.decimalesUnitario)
      : CERO;
  return { costoTotal, costoUnitario, lineas };
}

type BaseLinea = Pick<CostoLinea, 'id' | 'costoUnitario' | 'origen' | 'avisos'>;

function lineaProducto(
  l: LineaParaCosto,
  costo: Decimal,
  o: OpcionesCosto,
  enCamino: ReadonlySet<number>,
  memo: Map<number, Decimal>,
  base: BaseLinea,
): CostoLinea {
  const sinTotal = (aviso: AvisoCosto, calculo: CalculoLinea): CostoLinea => ({
    ...base,
    avisos: [...base.avisos, aviso],
    costoTotal: CERO,
    calculo,
    horas: null,
    costoSublista: null,
  });
  if (!l.idSublista) {
    if (esCero(l.eficiencia)) return sinTotal('eficienciaCero', 'producto');
    return {
      ...base,
      costoTotal: costo.multiplicar(l.cantidad).dividir(l.eficiencia),
      calculo: 'producto',
      horas: null,
      costoSublista: null,
    };
  }
  if (enCamino.has(l.idSublista)) return sinTotal('sublistaCiclica', 'sublista');
  const hija = o.sublistas.get(l.idSublista);
  if (!hija) return sinTotal('sublistaNoEncontrada', 'sublista');
  let unitarioHija = memo.get(hija.id);
  if (unitarioHija === undefined) {
    unitarioHija = calcular(hija, o, new Set([...enCamino, hija.id]), memo).costoUnitario;
    memo.set(hija.id, unitarioHija);
  }
  if (esCero(l.eficiencia)) return sinTotal('eficienciaCero', 'sublista');
  return {
    ...base,
    costoTotal: unitarioHija.multiplicar(l.cantidad).dividir(l.eficiencia),
    calculo: 'sublista',
    horas: null,
    costoSublista: unitarioHija,
  };
}

function lineaServicio(
  l: LineaParaCosto,
  costo: Decimal,
  o: OpcionesCosto,
  base: BaseLinea,
): CostoLinea {
  const avisos = [...base.avisos];
  // Segundos de la cantidad de la línea: solo con una unidad de tiempo (Corrige Dolibarr).
  let segundos = CERO;
  if (!l.idUnidad || !l.unidad) {
    avisos.push('sinUnidad');
  } else if (l.unidad.tipo !== 'time') {
    avisos.push('unidadNoEsDeTiempo');
  } else {
    segundos = l.cantidad.multiplicar(Decimal.desdeTexto(String(Math.trunc(l.unidad.escala ?? 0))));
  }
  const horas = segundos.dividir(SEGUNDOS_HORA);
  if (o.puestosActivos && l.idPuesto) {
    if (!l.puesto) {
      return {
        ...base,
        avisos: [...avisos, 'puestoNoEncontrado'],
        costoTotal: CERO,
        calculo: 'puesto',
        horas,
        costoSublista: null,
      };
    }
    const tarifa = (l.puesto.tarifaOperario ?? CERO).sumar(l.puesto.tarifaMaquina ?? CERO);
    return {
      ...base,
      avisos,
      costoTotal: segundos.multiplicar(tarifa).dividir(SEGUNDOS_HORA),
      calculo: 'puesto',
      horas,
      costoSublista: null,
    };
  }
  const duracion = horasDeDuracion(l.producto?.duracion ?? null);
  if (duracion) {
    // horas / (num / den) × costo, con una sola división al final.
    return {
      ...base,
      avisos,
      costoTotal: segundos
        .multiplicar(costo)
        .multiplicar(duracion.den)
        .dividir(SEGUNDOS_HORA.multiplicar(duracion.num)),
      calculo: 'duracion',
      horas,
      costoSublista: null,
    };
  }
  return {
    ...base,
    avisos,
    costoTotal: l.cantidad.multiplicar(costo),
    calculo: 'cantidad',
    horas,
    costoSublista: null,
  };
}
