import { deflateRawSync } from 'node:zlib';
import { leerFacturaDian } from './factura-xml-dian.js';
import { ADJUNTO, INVOICE } from './factura-xml-dian.ejemplo.js';
import { leerXml, textoDe, XmlInvalido } from './xml-ubl.js';

/** ZIP mínimo (deflate) con los archivos dados, como el que entrega la DIAN. */
function zip(archivos: Array<{ nombre: string; texto: string }>): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let desplazamiento = 0;
  for (const a of archivos) {
    const nombre = Buffer.from(a.nombre);
    const datos = deflateRawSync(Buffer.from(a.texto));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(datos.length, 18);
    local.writeUInt32LE(Buffer.byteLength(a.texto), 22);
    local.writeUInt16LE(nombre.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(datos.length, 20);
    central.writeUInt32LE(Buffer.byteLength(a.texto), 24);
    central.writeUInt16LE(nombre.length, 28);
    central.writeUInt32LE(desplazamiento, 42);
    locales.push(local, nombre, datos);
    centrales.push(central, nombre);
    desplazamiento += 30 + nombre.length + datos.length;
  }
  const dir = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(archivos.length, 8);
  fin.writeUInt16LE(archivos.length, 10);
  fin.writeUInt32LE(dir.length, 12);
  fin.writeUInt32LE(desplazamiento, 16);
  return Buffer.concat([...locales, dir, fin]);
}

describe('leerXml', () => {
  it('quita prefijos, decodifica entidades y lee CDATA', () => {
    const n = leerXml(
      '<a:R x="1 &amp; 2"><b:T>uno &lt;dos&gt; &#241;</b:T><c><![CDATA[<x>]]></c></a:R>',
    );
    expect(n.nombre).toBe('R');
    expect(n.attrs.x).toBe('1 & 2');
    expect(textoDe(n, 'T')).toBe('uno <dos> ñ');
    expect(textoDe(n, 'c')).toBe('<x>');
    // Un texto con un elemento en medio se junta; el elemento vacío no tiene texto.
    const m = leerXml('<?xml version="1.0"?><R>a<v/>b<w></w></R>');
    expect(m.texto).toBe('ab');
    expect(m.hijos.map((h) => [h.nombre, h.texto])).toEqual([
      ['v', ''],
      ['w', ''],
    ]);
  });

  it('rechaza DOCTYPE (sin entidades externas) y XML mal cerrado', () => {
    expect(() =>
      leerXml('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'),
    ).toThrow(XmlInvalido);
    // También detrás de la declaración y de un comentario.
    expect(() =>
      leerXml('<?xml version="1.0"?>\n<!-- c -->\n<!doctype x [<!ENTITY e "zzz">]><x>&e;</x>'),
    ).toThrow(/DOCTYPE/);
    expect(() => leerXml('<a><b></a>')).toThrow(/mal formado \(línea 1, columna 7\)/);
    expect(() => leerXml('<a>')).toThrow(XmlInvalido);
    expect(() => leerXml('')).toThrow(XmlInvalido);
  });
});

describe('leerFacturaDian', () => {
  it('AttachedDocument: cabecera, proveedor, totales e impuestos', () => {
    const f = leerFacturaDian(Buffer.from(ADJUNTO), 'ad.xml');
    expect(f).toMatchObject({
      numero: 'FE1234',
      fecha: '2026-12-01',
      vencimiento: '2026-12-31',
      cufe: 'abc123cufe',
      moneda: 'COP',
      nit: '900123456',
      dv: '7',
      proveedor: 'Distribuidora A & B S.A.S.',
      totales: {
        neto: '19000',
        iva: '3610',
        otrosImpuestos: '500',
        retenciones: '475',
        aPagar: '23110',
      },
    });
    expect(f.xml.startsWith('<?xml')).toBe(true);
  });

  it('líneas: código por prioridad, descuento %, regalo con su precio de referencia', () => {
    const [l1, l2, l3] = leerFacturaDian(Buffer.from(ADJUNTO), 'ad.xml').lineas;
    expect(l1).toMatchObject({
      codigo: 'G400',
      cantidad: '2',
      precio: '5000',
      descuento: '0',
      iva: '19',
    });
    // (9000 + 1000) / 3 y 1000 / 10000 = 10 %.
    expect(l2).toMatchObject({
      codigo: '7701234567890',
      descripcion: 'Jugo <caja>',
      precio: '3333.333333',
      descuento: '10',
      regalo: false,
    });
    expect(l3).toMatchObject({ codigo: 'VR1', precio: '2500', descuento: '100', regalo: true });
  });

  it('Invoice suelto y ZIP con el PDF y otro XML que no es la factura', () => {
    expect(leerFacturaDian(Buffer.from(INVOICE), 'fe.xml').numero).toBe('FE1234');
    const z = zip([
      { nombre: 'respuesta.xml', texto: '<ApplicationResponse/>' },
      { nombre: 'ad0900123456.xml', texto: ADJUNTO },
      { nombre: 'fe.pdf', texto: '%PDF-1.4' },
    ]);
    expect(leerFacturaDian(z, 'z.zip').cufe).toBe('abc123cufe');
    expect(() => leerFacturaDian(zip([{ nombre: 'a.pdf', texto: 'x' }]), 'z.zip')).toThrow(
      /no trae ningún XML/,
    );
  });

  it('nota crédito, línea sin cantidad y archivo que no es XML: rechazados', () => {
    expect(() => leerFacturaDian(Buffer.from('<CreditNote/>'), 'nc.xml')).toThrow(/nota/);
    expect(() =>
      leerFacturaDian(
        Buffer.from(
          INVOICE.replace(
            '<cbc:InvoicedQuantity unitCode="94">2<',
            '<cbc:InvoicedQuantity unitCode="94">0<',
          ),
        ),
        'fe.xml',
      ),
    ).toThrow(/no tiene cantidad/);
    expect(() => leerFacturaDian(Buffer.from('%PDF-1.4'), 'fe.pdf')).toThrow(/Suba el XML/);
  });
});
