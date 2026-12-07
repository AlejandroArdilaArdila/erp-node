import { Decimal } from '@erp/shared';
import {
  buscar,
  hijo,
  hijos,
  leerXml,
  leerZip,
  type NodoXml,
  textoDe,
  XmlInvalido,
} from './xml-ubl.js';

/** Línea de la factura electrónica del proveedor (montos en texto decimal). */
export interface LineaXmlDian {
  indice: number;
  /** Código del proveedor (AdditionalItemIdentification, Sellers… o Standard…). */
  codigo: string;
  descripcion: string;
  cantidad: string;
  /** Precio unitario sin IVA antes del descuento: (neto + descuento) / cantidad. */
  precio: string;
  /** Descuento % de la línea (100 en un regalo). */
  descuento: string;
  iva: string;
  /** Neto de la línea (LineExtensionAmount; en un regalo, 0). */
  neto: string;
  /** Impuestos distintos del IVA de la línea (INC, ICL, IBUA, ICUI, ADV…). */
  otrosImpuestos: string;
  regalo: boolean;
}

export interface FacturaXmlDian {
  numero: string;
  fecha: string;
  vencimiento: string | null;
  cufe: string | null;
  /** Texto del QR (DianExtensions/QRCode). */
  qr: string | null;
  moneda: string;
  nit: string;
  dv: string | null;
  proveedor: string;
  lineas: LineaXmlDian[];
  totales: {
    neto: string;
    sinImpuestos: string;
    iva: string;
    otrosImpuestos: string;
    retenciones: string;
    descuentoCabecera: string;
    cargos: string;
    aPagar: string;
  };
  /** El XML del Invoice (para guardarlo con la factura). */
  xml: string;
}

const CERO = Decimal.CERO;
const dec = (t: string): Decimal => (t === '' ? CERO : Decimal.desdeTexto(t));
const suma = (xs: Decimal[]) => xs.reduce((a, b) => a.sumar(b), CERO);
const fecha = (t: string) => (/^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null);

/** IVA (TaxScheme 01) y lo demás de un nodo con cac:TaxTotal. */
function impuestos(n: NodoXml | undefined): {
  ivaPct: Decimal | null;
  iva: Decimal;
  otros: Decimal;
} {
  let ivaPct: Decimal | null = null;
  let iva = CERO;
  let otros = CERO;
  for (const tt of hijos(n, 'TaxTotal')) {
    for (const st of hijos(tt, 'TaxSubtotal')) {
      const esquema = textoDe(st, 'TaxCategory/TaxScheme/ID');
      const monto = dec(textoDe(st, 'TaxAmount'));
      if (esquema === '01') {
        iva = iva.sumar(monto);
        const pct = textoDe(st, 'TaxCategory/Percent');
        if (pct !== '' && (ivaPct === null || dec(pct).mayorQue(ivaPct))) ivaPct = dec(pct);
      } else otros = otros.sumar(monto);
    }
  }
  return { ivaPct, iva, otros };
}

function linea(l: NodoXml, indice: number): LineaXmlDian {
  const item = hijo(l, 'Item');
  const codigo =
    textoDe(item, 'AdditionalItemIdentification/ID') ||
    textoDe(item, 'SellersItemIdentification/ID') ||
    textoDe(item, 'StandardItemIdentification/ID');
  const cantidad = dec(textoDe(l, 'InvoicedQuantity'));
  if (!cantidad.mayorQue(CERO)) {
    throw new XmlInvalido(`La línea ${indice + 1} no tiene cantidad.`);
  }
  const neto = dec(textoDe(l, 'LineExtensionAmount'));
  const descuento = suma(
    hijos(l, 'AllowanceCharge')
      .filter((a) => textoDe(a, 'ChargeIndicator') === 'false')
      .map((a) => dec(textoDe(a, 'Amount'))),
  );
  const imp = impuestos(l);
  const referencia = hijo(l, 'PricingReference/AlternativeConditionPrice/PriceAmount');
  const regalo =
    textoDe(l, 'FreeOfChargeIndicator') === 'true' || (!neto.mayorQue(CERO) && !!referencia);
  const bruto = neto.sumar(descuento);
  const precio = regalo
    ? dec(referencia?.texto.trim() ?? '').mayorQue(CERO)
      ? dec(referencia?.texto.trim() ?? '')
      : dec(textoDe(l, 'Price/PriceAmount'))
    : bruto.dividir(cantidad);
  const pctDescuento = regalo
    ? Decimal.desdeTexto('100')
    : bruto.mayorQue(CERO)
      ? descuento.multiplicar(Decimal.desdeTexto('100')).dividir(bruto)
      : CERO;
  return {
    indice,
    codigo,
    descripcion: textoDe(item, 'Description') || codigo,
    cantidad: cantidad.toString(),
    precio: precio.redondear(6).toString(),
    descuento: pctDescuento.redondear(6).toString(),
    iva: (imp.ivaPct ?? CERO).toString(),
    neto: neto.toString(),
    otrosImpuestos: imp.otros.toString(),
    regalo,
  };
}

function desdeInvoice(inv: NodoXml, xml: string): FacturaXmlDian {
  const proveedor = hijo(inv, 'AccountingSupplierParty/Party');
  const nitNodo =
    hijo(proveedor, 'PartyTaxScheme/CompanyID') ?? hijo(proveedor, 'PartyLegalEntity/CompanyID');
  const nit = (nitNodo?.texto ?? '').replace(/\D/g, '');
  if (nit === '') throw new XmlInvalido('El XML no trae el NIT del proveedor.');
  const numero = textoDe(inv, 'ID');
  const emision = fecha(textoDe(inv, 'IssueDate'));
  if (numero === '' || !emision) throw new XmlInvalido('El XML no trae número o fecha.');
  const total = hijo(inv, 'LegalMonetaryTotal');
  const imp = impuestos(inv);
  const lineas = hijos(inv, 'InvoiceLine').map(linea);
  if (lineas.length === 0) throw new XmlInvalido('La factura no trae líneas.');
  const cabecera = hijos(inv, 'AllowanceCharge');
  const deCabecera = (cargo: boolean) =>
    suma(
      cabecera
        .filter((a) => textoDe(a, 'ChargeIndicator') === String(cargo))
        .map((a) => dec(textoDe(a, 'Amount'))),
    ).toString();
  return {
    numero,
    fecha: emision,
    vencimiento:
      fecha(textoDe(inv, 'DueDate')) ?? fecha(textoDe(inv, 'PaymentMeans/PaymentDueDate')),
    cufe: textoDe(inv, 'UUID') || null,
    qr: buscar(inv, 'QRCode')?.texto.trim() || null,
    moneda: textoDe(inv, 'DocumentCurrencyCode') || 'COP',
    nit,
    dv: nitNodo?.attrs.schemeID ?? null,
    proveedor:
      textoDe(proveedor, 'PartyTaxScheme/RegistrationName') ||
      textoDe(proveedor, 'PartyLegalEntity/RegistrationName') ||
      textoDe(proveedor, 'PartyName/Name'),
    lineas,
    totales: {
      neto: dec(textoDe(total, 'LineExtensionAmount')).toString(),
      sinImpuestos: dec(textoDe(total, 'TaxExclusiveAmount')).toString(),
      iva: imp.iva.toString(),
      otrosImpuestos: imp.otros.toString(),
      retenciones: suma(
        hijos(inv, 'WithholdingTaxTotal').map((w) => dec(textoDe(w, 'TaxAmount'))),
      ).toString(),
      descuentoCabecera: deCabecera(false),
      cargos: deCabecera(true),
      aPagar: dec(textoDe(total, 'PayableAmount')).toString(),
    },
    xml,
  };
}

/** Invoice de un XML: suelto o dentro de un AttachedDocument (CDATA en ExternalReference). */
function invoiceDe(xml: string): { nodo: NodoXml; xml: string } {
  const doc = leerXml(xml);
  if (doc.nombre === 'Invoice') return { nodo: doc, xml };
  if (doc.nombre === 'CreditNote' || doc.nombre === 'DebitNote') {
    throw new XmlInvalido('El archivo es una nota, no una factura.');
  }
  if (doc.nombre !== 'AttachedDocument') {
    throw new XmlInvalido('El archivo no es una factura electrónica de la DIAN.');
  }
  const descripcion = hijos(hijo(doc, 'Attachment'), 'ExternalReference')
    .map((r) => hijo(r, 'Description')?.texto ?? '')
    .find((t) => t.includes('Invoice'));
  const embebido = descripcion ?? buscar(doc, 'Description')?.texto ?? '';
  if (!embebido.includes('Invoice')) {
    throw new XmlInvalido('El AttachedDocument no trae la factura.');
  }
  const nodo = leerXml(embebido.trim());
  if (nodo.nombre !== 'Invoice') {
    throw new XmlInvalido(
      nodo.nombre === 'CreditNote'
        ? 'El archivo es una nota, no una factura.'
        : 'El AttachedDocument no trae la factura.',
    );
  }
  return { nodo, xml: embebido.trim() };
}

/**
 * Factura de proveedor desde el archivo que entrega la DIAN (cargar_facturas.lib.php de integros):
 * XML (AttachedDocument o Invoice suelto) o ZIP con el XML. Corrige integros: admite el Invoice
 * suelto, toma el XML del ZIP que de verdad es la factura (integros tomaba el último), suma todos
 * los TaxTotal de IVA (integros, solo el primero), montos con decimal exacto y una línea sin
 * cantidad se rechaza (integros dividía por cero).
 */
export function leerFacturaDian(archivo: Buffer, nombre: string): FacturaXmlDian {
  const esZip = archivo.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (!esZip) {
    if (!/\.xml$/i.test(nombre) && !archivo.subarray(0, 200).toString('utf8').includes('<')) {
      throw new XmlInvalido('Suba el XML o el ZIP de la factura electrónica.');
    }
    const { nodo, xml } = invoiceDe(archivo.toString('utf8'));
    return desdeInvoice(nodo, xml);
  }
  const xmls = leerZip(archivo, (n) => /\.xml$/i.test(n));
  const errores: string[] = [];
  for (const x of xmls) {
    try {
      const { nodo, xml } = invoiceDe(x.datos.toString('utf8'));
      return desdeInvoice(nodo, xml);
    } catch (e) {
      errores.push(`${x.nombre}: ${(e as Error).message}`);
    }
  }
  throw new XmlInvalido(
    xmls.length === 0
      ? 'El ZIP no trae ningún XML.'
      : `El ZIP no trae una factura válida (${errores.join('; ')}).`,
  );
}
