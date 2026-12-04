import {
  contenidoOrdenCompra,
  type DatosOrdenCompraPdf,
  dibujarOrdenCompra,
  htmlATextoPlano,
  sustituirVariables,
} from './orden-compra-pdf.js';

const LINEA = {
  nombre: 'Café',
  descripcion: null,
  cantidad: '12.0000',
  precio: '6200.0000',
  descuento: '0.00',
  iva: '19.000',
  subtotal: '74400.00',
  total: '88536.00',
};
const DATOS: DatosOrdenCompraPdf = {
  ref: '(PROV2)',
  estadoDolibarr: 0,
  fecha: '2026-12-04',
  entrega: null,
  refProveedor: null,
  proveedor: { nombre: 'Compensar', nit: '860066942' },
  empresa: {
    nombre: 'JOSE MARIA S.A.S.',
    nit: '999',
    direccion: 'Cra 8\nNorte',
    telefono: '',
    ciudad: 'Bogotá',
    pais: 'Colombia',
  },
  moneda: 'COP',
  lineas: [
    { ...LINEA, descuento: '10.00', subtotal: '66960.00', total: '79682.40' },
    { ...LINEA, nombre: 'Té', descripcion: 'Caja<br>x 12', iva: '5.000', total: '78120.00' },
    { ...LINEA, nombre: 'Agua', descripcion: 'agua', iva: '0.000', total: '74400.00' },
  ],
  total: '232202.40',
  condicionPago: '30 días',
  metodoPago: 'Efectivo',
  proyecto: null,
  cuentaBancaria: null,
  notaPublica: null,
  descuentoGlobal: null,
};

describe('PDF de la orden de compra (formato pdf_orden_compra_simple)', () => {
  it('filas, bruto − descuentos = subtotal, IVA por tarifa (de menor a mayor) y total', () => {
    const c = contenidoOrdenCompra(DATOS);
    expect(c.empresa).toEqual([
      'JOSE MARIA S.A.S.',
      'Nit 999',
      '',
      'Cra 8 Norte',
      'Bogotá - Colombia',
    ]);
    expect(c.caja).toEqual([
      ['Para', 'Compensar'],
      ['Nit', '860066942'],
      ['Fecha', '2026-12-04'],
    ]);
    expect(c.filas[0]).toEqual([
      '1',
      'Café',
      '12.00',
      '6,200.00',
      '7,440.00',
      '19 %',
      '0 %',
      '79,682.40',
    ]);
    expect(c.filas[1][1]).toBe('Té\nCaja\nx 12');
    // La descripción igual a la etiqueta no se repite.
    expect(c.filas[2][1]).toBe('Agua');
    expect(c.totales).toEqual([
      ['Total Bruto', '223,200.00'],
      ['Descuentos', '7,440.00'],
      ['Subtotal', '215,760.00'],
      ['IVA 5%', '3,720.00'],
      ['IVA 19%', '12,722.40'],
      ['Total a Pagar\nCOP', '232,202.40'],
    ]);
    expect(c.moneda).toBe('Peso colombiano (COP)');
    expect(c.observaciones).toBe('Forma de pago: 30 días\nMétodo de pago: Efectivo');
  });

  it('observaciones: la nota con sus variables, sin repetir el dato; descuento global informativo', () => {
    const c = contenidoOrdenCompra({
      ...DATOS,
      notaPublica: '<p>Pago: __METODO_PAGO__ &amp; listo</p><p>Envío: __METODO_ENVIO__</p>',
      descuentoGlobal: '5.0000',
    });
    expect(c.observaciones).toBe(
      'Forma de pago: 30 días\nDescuento global: 5 % (se aplica en el pago, no en estos valores)\nPago: Efectivo & listo',
    );
  });

  it('variables y HTML como integros', () => {
    expect(sustituirVariables('A __X__\nB __Y__\nC', { __X__: '1', __Y__: '' })).toBe('A 1\nC');
    expect(sustituirVariables('<ol><li>__Y__</li><li>ok</li></ol>', { __Y__: '' })).toBe(
      '<ol><li>ok</li></ol>',
    );
    expect(sustituirVariables('<p>__X__</p>', { __X__: 'a<b' })).toBe('<p>a&lt;b</p>');
    expect(htmlATextoPlano('<p>uno</p>\n<p>dos<br>tres</p><p></p><p></p><p></p><p>x</p>')).toBe(
      'uno\ndos\ntres\n\nx',
    );
    expect(htmlATextoPlano('  a  \r\n b ')).toBe('a\nb');
  });

  it('dibuja un PDF (varias hojas)', async () => {
    const muchas = { ...DATOS, lineas: Array.from({ length: 60 }, () => LINEA) };
    const pdf = await dibujarOrdenCompra(contenidoOrdenCompra(muchas), muchas, {
      papel: 'A4',
      logo: null,
      marcaAgua: 'BORRADOR',
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length).toBeGreaterThan(1);
  });
});
