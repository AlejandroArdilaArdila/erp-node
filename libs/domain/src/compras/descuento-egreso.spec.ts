import { lineasDescuentoProveedor } from './descuento-egreso.js';

const ASIENTO = [
  {
    cuenta: '14350501',
    nombre: 'Mercancías',
    grupo: 3,
    neto: '1000',
    debito: '1000',
    credito: '0',
  },
  {
    cuenta: '24080501',
    nombre: 'IVA descontable',
    grupo: 4,
    neto: '190',
    debito: '190',
    credito: '0',
  },
  {
    cuenta: '23654001',
    nombre: 'Retefuente compras',
    grupo: 7,
    neto: '-25',
    debito: '0',
    credito: '25',
  },
  {
    cuenta: '22050101',
    nombre: 'Proveedores',
    grupo: 12,
    neto: '-1165',
    debito: '0',
    credito: '1165',
  },
];

describe('lineasDescuentoProveedor (integrosMovimientosDescuentoPago, proveedor)', () => {
  it('descuento, IVA y retención en proporción; la cuenta por pagar cuadra amarrada a la factura', () => {
    const r = lineasDescuentoProveedor({
      ref: 'SI1',
      subtotal: '1000',
      descuento: '100',
      cuentaDescuento: '42104001',
      asiento: ASIENTO,
    });
    expect(r).toEqual({
      cuentaPorPagar: '22050101',
      ajuste: '116.5',
      lineas: [
        {
          cuenta: '42104001',
          detalle: 'Descuento SI1',
          descripcion: 'Descuento sobre la factura SI1',
          debito: '0',
          credito: '100',
          amarrada: false,
        },
        {
          cuenta: '24080501',
          detalle: 'IVA descontable - Base: $100,00',
          descripcion: 'Ajuste por descuento',
          debito: '0',
          credito: '19',
          amarrada: false,
        },
        {
          cuenta: '23654001',
          detalle: 'Retefuente compras - Base: $100,00',
          descripcion: 'Ajuste por descuento',
          debito: '2.5',
          credito: '0',
          amarrada: false,
        },
        {
          cuenta: '22050101',
          detalle: 'SI1',
          descripcion: 'Ajuste neto por descuento',
          debito: '116.5',
          credito: '0',
          amarrada: true,
        },
      ],
    });
  });

  it('redondea cada línea a 2 decimales como PHP y la base con miles', () => {
    const r = lineasDescuentoProveedor({
      ref: 'SI2',
      subtotal: '3333.33',
      descuento: '1234.56',
      cuentaDescuento: '42104001',
      asiento: ASIENTO.map((c) => (c.grupo === 4 ? { ...c, neto: '633.33' } : c)),
    });
    if ('error' in r) throw new Error(r.error);
    // 633.33 × 1234.56 / 3333.33 = 234.5664… → 234.57; 25 × 0.37036… = 9.259… → 9.26
    expect(r.lineas[1]).toMatchObject({
      credito: '234.57',
      detalle: 'IVA descontable - Base: $1.234,56',
    });
    expect(r.lineas[2]).toMatchObject({ debito: '9.26' });
    expect(r.ajuste).toBe('1459.87');
  });

  it('errores de integros: sin asiento, sin cuenta por pagar, mayor que el subtotal', () => {
    const base = { ref: 'SI3', subtotal: '1000', descuento: '10', cuentaDescuento: '42104001' };
    expect(lineasDescuentoProveedor({ ...base, asiento: [] })).toEqual({
      error: 'La factura SI3 no está contabilizada: no se puede calcular el descuento.',
    });
    expect(
      lineasDescuentoProveedor({ ...base, asiento: ASIENTO.filter((c) => c.grupo !== 12) }),
    ).toEqual({ error: 'No se encontró la cuenta por pagar en el asiento de la factura SI3.' });
    expect(lineasDescuentoProveedor({ ...base, descuento: '1000.02', asiento: ASIENTO })).toEqual({
      error: 'El descuento es mayor que el subtotal de la factura SI3.',
    });
    expect(lineasDescuentoProveedor({ ...base, subtotal: '0', asiento: ASIENTO })).toEqual({
      error: 'La factura no tiene subtotal para calcular el descuento.',
    });
  });
});
