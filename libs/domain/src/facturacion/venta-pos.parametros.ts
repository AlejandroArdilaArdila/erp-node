import {
  carbonParse,
  Decimal,
  fechaDelPosEnHoraLocal,
  formatearFechaHora,
  laravelFilled,
  mbSubstr,
  phpBooleano,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpJsonEncode,
  phpString,
  phpTrim,
  phpValorEnlazado,
} from '@erp/shared';

/**
 * Armado de los 50 parámetros de `sp_pos_validar_factura_pos`, réplica de
 * `FacturacionService::validarFacturaPos` de apipos. Cada parámetro lleva el
 * mismo nombre de campo, conversión y valor por defecto que en apipos; las
 * diferencias están marcadas con "Corrige apipos".
 */

type Entrada = Record<string, unknown>;

/** `$request->input($clave)`, crudo, como lo enlaza PDO (array → 500). */
const crudo = (e: Entrada, clave: string) => phpValorEnlazado(e[clave]);
/** `(int) $request->input($clave)` */
const entero = (e: Entrada, clave: string, porDefecto: unknown = null) =>
  phpEnteroDeEntrada(e[clave] ?? porDefecto);
/** `(float) $valor` como número (PDO lo enlaza como texto). */
const decimal = (valor: unknown) => Decimal.desdeValorPhp(valor ?? 0).aNumero();
/** `$request->filled($clave) ? (float) … : null` */
const decimalOpcional = (e: Entrada, clave: string) =>
  laravelFilled(e, clave) ? decimal(e[clave]) : null;
/** `$request->boolean($clave)` */
const booleano = (e: Entrada, clave: string) => phpBooleano(e[clave]);
/** `$request->input($clave) ?: null` */
const oNulo = (e: Entrada, clave: string) => (phpEsFalso(e[clave]) ? null : crudo(e, clave));
/** `trim((string) $valor)`; un array es un 500 en apipos. */
const texto = (valor: unknown) => {
  if (valor !== null && typeof valor === 'object') throw new Error('Array to string conversion');
  return phpTrim(phpString(valor));
};

const esObjeto = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** `$linea[$clave] ?? $porDefecto` */
const de = (linea: Record<string, unknown>, clave: string, porDefecto: unknown = null) =>
  linea[clave] ?? porDefecto;
/** Primer valor no nulo de varias claves (`$a ?? $b ?? null`). */
const primero = (linea: Record<string, unknown>, ...claves: string[]) => {
  for (const clave of claves) {
    if (linea[clave] !== undefined && linea[clave] !== null) return linea[clave];
  }
  return null;
};

/**
 * Una línea de `lines` como la arma apipos para `sp_pos_crear_lineas_factura_bulk`.
 * Corrige apipos: sin `lote` no falla ("Undefined array key" era un 500).
 */
function lineaParaSp(linea: Record<string, unknown>) {
  const descripcion = texto(linea.description ?? '');
  const variante = linea.variante;
  return {
    idProduct: phpEnteroDeEntrada(linea.idProduct ?? 0),
    cant: decimal(linea.cant),
    precio: de(linea, 'precio'),
    tva_tx: de(linea, 'tva_tx'),
    nivelPrecio: de(linea, 'nivelPrecio'),
    descuento: de(linea, 'descuento', 0),
    discount: de(linea, 'discount', 0),
    accion: de(linea, 'accion', 'guardar'),
    lote: phpEsFalso(linea.lote) ? null : linea.lote,
    fk_plantilla: phpEnteroDeEntrada(linea.fk_plantilla ?? 0),
    observaciones: de(linea, 'observaciones'),
    note: de(linea, 'note'),
    description: descripcion !== '' ? mbSubstr(descripcion, 255) : null,
    localtax1_tx: de(linea, 'localtax1_tx'),
    localtax1_type: de(linea, 'localtax1_type'),
    localtax2_tx: de(linea, 'localtax2_tx'),
    localtax2_type: de(linea, 'localtax2_type'),
    descuentoPorcentaje: primero(linea, 'descuentoPorcentaje', 'discount'),
    precioUnitario: primero(linea, 'precioUnitario', 'nivelPrecioSinIva'),
    precioUnitarioConIva: primero(linea, 'precioUnitarioConIva', 'nivelPrecioConIva'),
    totalSinIva: primero(linea, 'totalSinIva', 'precioTotalSinIva'),
    totalIva: primero(linea, 'totalIva', 'ivaTotal', 'valorIva', 'ivaConDescuento'),
    totalConIva: primero(linea, 'totalConIva', 'precioTotalConDescuento'),
    totalImpuestoLocal1: de(linea, 'totalImpuestoLocal1'),
    totalImpuestoLocal2: de(linea, 'totalImpuestoLocal2'),
    costoUnitario: de(linea, 'costoUnitario'),
    ibua: de(linea, 'ibua'),
    icl: de(linea, 'icl'),
    adv: de(linea, 'adv'),
    icui: de(linea, 'icui'),
    impuestoConsumo: de(linea, 'impuestoConsumo'),
    otrosImpuestos: de(linea, 'otrosImpuestos'),
    retefuente: de(linea, 'retefuente'),
    reteica: de(linea, 'reteica'),
    reteiva: de(linea, 'reteiva'),
    ventilation_retefuente: de(linea, 'ventilation_retefuente'),
    ventilation_reteica: de(linea, 'ventilation_reteica'),
    ventilation_reteiva: de(linea, 'ventilation_reteiva'),
    tarifa_retencion_aplicada: de(linea, 'tarifa_retencion_aplicada'),
    base_retencion_aplicada: de(linea, 'base_retencion_aplicada'),
    variante: esObjeto(variante)
      ? { atributo: texto(variante.atributo ?? ''), valor: texto(variante.valor ?? '') }
      : null,
  };
}

export type LineaParaSp = ReturnType<typeof lineaParaSp>;

/** Las líneas de la venta (`collect($request->input('lines'))->map(...)`). */
export function lineasParaSp(lines: unknown): LineaParaSp[] {
  const lista = Array.isArray(lines) ? lines : esObjeto(lines) ? Object.values(lines) : [];
  // Una línea que no es objeto era un 500 en apipos; aquí se ignora y el
  // procedimiento valida que quede al menos una.
  return lista.filter(esObjeto).map(lineaParaSp).map(completarTotales);
}

/** Líneas que llegaron sin ningún total (B37): para identificar qué POS las manda. */
export function lineasSinTotales(lines: unknown): number {
  const lista = Array.isArray(lines) ? lines : esObjeto(lines) ? Object.values(lines) : [];
  return lista
    .filter(esObjeto)
    .map(lineaParaSp)
    .filter((l) => l.totalSinIva === null && l.totalIva === null && l.totalConIva === null).length;
}

const CIEN = Decimal.desdeTexto('100');
const UNO = Decimal.desdeTexto('1');

/**
 * Corrige apipos (B37): una línea que llega con precio pero SIN totales
 * (totalSinIva, totalIva y totalConIva) quedaba en llx_facturedet con totales
 * NULL y la factura en 0 aunque se cobrara (41 de 57 ventas de mercaboy). Se
 * calculan con la misma regla del POS, verificada contra las 128 líneas que sí
 * traen totales y contra lo cobrado en esas 41 facturas: base con IVA y pesos
 * enteros (calcul_price_total de Dolibarr con price_base_type 'TTC'):
 *   total con IVA = round(precio con IVA × cantidad × (1 − descuento %))
 *   total sin IVA = round(total con IVA ÷ (1 + IVA %));  IVA = la diferencia.
 * Si no viene el precio con IVA, se toma el precio sin IVA × (1 + IVA %).
 * Una línea que trae algún total se deja tal cual.
 */
export function completarTotales(l: LineaParaSp): LineaParaSp {
  if (l.totalSinIva !== null || l.totalIva !== null || l.totalConIva !== null) return l;
  if (l.precioUnitarioConIva === null && l.precioUnitario === null) return l;
  const iva = UNO.sumar(Decimal.desdeValorPhp(l.tva_tx).dividir(CIEN));
  if (!iva.mayorQue(Decimal.CERO)) return l;
  const unitarioConIva =
    l.precioUnitarioConIva !== null
      ? Decimal.desdeValorPhp(l.precioUnitarioConIva)
      : Decimal.desdeValorPhp(l.precioUnitario).multiplicar(iva);
  const descuento = UNO.restar(Decimal.desdeValorPhp(l.descuentoPorcentaje ?? 0).dividir(CIEN));
  const conIva = unitarioConIva
    .multiplicar(Decimal.desdeValorPhp(l.cant))
    .multiplicar(descuento)
    .redondear(0);
  const sinIva = conIva.dividir(iva).redondear(0);
  return {
    ...l,
    totalSinIva: sinIva.aNumero(),
    totalIva: conIva.restar(sinIva).aNumero(),
    totalConIva: conIva.aNumero(),
  };
}

/** 'provisional' si el POS lo marca (resolverModoTicket de apipos); si no, 'normal'. */
export const modoTicket = (e: Entrada) => (booleano(e, 'provisional') ? 'provisional' : 'normal');

/**
 * `fecha` de la venta. Corrige apipos: sin fecha, la hora local (apipos usaba
 * la UTC); con zona horaria, convertida a hora local. Un texto que no es fecha
 * se pasa tal cual, como apipos, y lo valida el procedimiento.
 */
function fechaVenta(e: Entrada, ahora: Date): unknown {
  if (!('fecha' in e)) return formatearFechaHora(ahora).slice(0, 16);
  const valor = e.fecha;
  if (typeof valor === 'string') {
    const escrita = carbonParse(valor);
    const local = escrita ? fechaDelPosEnHoraLocal(valor, ahora) : null;
    // Solo cambia si traía zona horaria; si no, el texto tal cual (como apipos).
    if (escrita && local !== escrita.fechaHora) return local;
  }
  return phpValorEnlazado(valor);
}

/** Los 50 parámetros del CALL, en orden. */
export function parametrosVentaPos(e: Entrada, lineas: LineaParaSp[], ahora: Date): unknown[] {
  const tipoFac = entero(e, 'tipo_fac', 0);
  const modo = modoTicket(e);
  const refLocalApertura = texto(e.fk_caja_local ?? '');
  const metodosPago = e.metodoPago;

  return [
    crudo(e, 'fk_facture') ?? ('fk_facture' in e ? null : 0),
    fechaVenta(e, ahora),
    entero(e, 'customerId'),
    entero(e, 'employeeId'),
    '',
    crudo(e, 'notaPrivada'),
    laravelFilled(e, 'nivelPrecioGlobal') ? phpString(e.nivelPrecioGlobal) : null,
    modo !== 'provisional' ? entero(e, 'cashId') : 0,
    phpJsonEncode(lineas),
    Array.isArray(metodosPago) || esObjeto(metodosPago) ? phpJsonEncode(metodosPago) : null,
    String(tipoFac),
    texto(e.refLocal ?? ''),
    decimal(e.efectivo ?? 0),
    decimal(e.regreso ?? 0),
    modo,
    tipoFac,
    0,
    refLocalApertura !== '' && modo !== 'provisional' ? refLocalApertura : null,
    oNulo(e, 'direccionEntrega'),
    oNulo(e, 'telefonoEntrega'),
    oNulo(e, 'detalleEntrega'),
    entero(e, 'numeroBolsas', 0),
    entero(e, 'tipoEntrega', 0),
    decimalOpcional(e, 'lat'),
    decimalOpcional(e, 'lng'),
    entero(e, 'id_coupon', 0),
    entero(e, 'total_field', 0),
    booleano(e, 'eliminarItems'),
    booleano(e, 'cotizacion') || booleano(e, 'esCotizacion'),
    booleano(e, 'autorizacion'),
    booleano(e, 'app'),
    crudo(e, 'fecha_pos'),
    booleano(e, 'tuvo_error'),
    crudo(e, 'detalle_error'),
    booleano(e, 'numeracionLocal'),
    crudo(e, 'numFacLocal'),
    laravelFilled(e, 'consecutivoLocal') ? entero(e, 'consecutivoLocal') : null,
    crudo(e, 'cufeLocal'),
    crudo(e, 'qrLocal'),
    crudo(e, 'resolucionLocal'),
    crudo(e, 'resolucionNumeroLocal'),
    crudo(e, 'softwareIdLocal'),
    crudo(e, 'fechaFacturaLocal'),
    crudo(e, 'notaPublica'),
    booleano(e, 'desbloquear'),
    booleano(e, 'lineasCalculadas'),
    decimalOpcional(e, 'retefuente'),
    decimalOpcional(e, 'reteica'),
    decimalOpcional(e, 'reteiva'),
    laravelFilled(e, 'notaFacturacion') ? texto(e.notaFacturacion) : null,
  ];
}
