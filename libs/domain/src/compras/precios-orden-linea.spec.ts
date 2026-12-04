import { margenCompra, precioCompraOrden, preciosPorProveedor } from './precios-orden-linea.js';

const tarifa = (idProveedor: number, precio: string, cantidadMinima = '1', descuento = '0') => ({
  idProducto: 5,
  idProveedor,
  proveedor: `P${idProveedor}`,
  precio,
  descuento,
  cantidadMinima,
});

describe('precios de compra de la orden por línea', () => {
  it('por proveedor: la última factura manda; sin factura, la tarifa de menor cantidad mínima', () => {
    const lista = preciosPorProveedor(
      [tarifa(140, '6480', '52'), tarifa(140, '6000', '10', '5'), tarifa(141, '7000')],
      [
        {
          idProducto: 5,
          idProveedor: 141,
          proveedor: 'P141',
          precio: '6900',
          descuento: '10',
          fecha: '2026-11-30',
        },
      ],
    );
    expect(lista).toEqual([
      expect.objectContaining({
        idProveedor: 140,
        precio: '5700',
        fuente: 'tarifa',
        cantidadMinima: '10',
      }),
      expect.objectContaining({
        idProveedor: 141,
        precio: '6210',
        fuente: 'factura',
        fecha: '2026-11-30',
      }),
    ]);
  });

  it('sin precio del proveedor: el más alto de los otros; los otros del más barato al más caro', () => {
    const lista = preciosPorProveedor(
      [tarifa(137, '30555'), tarifa(140, '31200'), tarifa(136, '30000')],
      [],
    );
    const r = precioCompraOrden(141, lista);
    expect(r.propio).toBeNull();
    expect(r.fuente).toBe('otros');
    expect(r.porDefecto).toBe('31200');
    expect(r.otros.map((o) => o.idProveedor)).toEqual([136, 137, 140]);
    const propio = precioCompraOrden(137, lista);
    expect(propio).toMatchObject({ porDefecto: '30555', fuente: 'tarifa', masAltoOtros: '31200' });
    expect(precioCompraOrden(1, [])).toMatchObject({ porDefecto: null, fuente: null });
  });

  it('margen como compras sugeridas: sobre la venta o sobre el costo (con especiales)', () => {
    expect(margenCompra('10000', '7500', '0', 'rentabilidad')).toBe('25');
    expect(margenCompra('10000', '7500', '500', 'utilidad')).toBe('25');
    expect(margenCompra('0', '7500', '0', 'rentabilidad')).toBeNull();
    expect(margenCompra('10000', '0', '0', 'utilidad')).toBeNull();
  });
});
