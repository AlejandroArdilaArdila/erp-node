import {
  cantidadInicial,
  type LineaElegida,
  ordenesDelPedido,
  proveedorComun,
  proveedoresDistintos,
} from './pedido-sugeridas';

const linea = (p: Partial<LineaElegida>): LineaElegida => ({
  idProducto: 1,
  idAlmacen: 0,
  ref: 'R',
  producto: 'P',
  idProveedor: 9,
  proveedor: 'Prov',
  cantidad: '1',
  ...p,
});

describe('pedido de compras sugeridas', () => {
  it('agrupa por almacén, ignora cantidades vacías o en cero y normaliza la coma', () => {
    const e = ordenesDelPedido(
      9,
      'month',
      [
        linea({ idProducto: 1, idAlmacen: 3, cantidad: '2,5' }),
        linea({ idProducto: 2, idAlmacen: 4, cantidad: '1' }),
        linea({ idProducto: 3, idAlmacen: 3, cantidad: '0' }),
        linea({ idProducto: 4, idAlmacen: 3, cantidad: '' }),
        linea({ idProducto: 5, idAlmacen: 3, cantidad: '7' }),
      ],
      new Map([[5, '1190,5']]),
    );
    expect(e).toEqual({
      idProveedor: 9,
      periodo: 'month',
      ordenes: [
        {
          idAlmacen: 3,
          lineas: [
            { idProducto: 1, cantidad: '2.5', precioNegociado: null },
            { idProducto: 5, cantidad: '7', precioNegociado: '1190.5' },
          ],
        },
        { idAlmacen: 4, lineas: [{ idProducto: 2, cantidad: '1', precioNegociado: null }] },
      ],
    });
  });

  it('almacén 0 va como null (la empresa no compra por almacén)', () => {
    expect(ordenesDelPedido(9, 'week', [linea({})], new Map()).ordenes[0]!.idAlmacen).toBeNull();
  });

  it('proveedor común, varios y sin proveedor', () => {
    expect(proveedorComun([linea({}), linea({ idProducto: 2 })])).toEqual({ id: 9, nombre: 'Prov' });
    expect(proveedorComun([linea({}), linea({ idProveedor: 8 })])).toBeNull();
    expect(proveedorComun([linea({ idProveedor: null })])).toBeNull();
    expect(proveedoresDistintos([linea({}), linea({ idProveedor: 8 }), linea({})])).toBe(2);
  });

  it('cantidad inicial: la sugerencia sin decimales de más; nada si no sugiere', () => {
    expect(cantidadInicial(12)).toBe('12');
    expect(cantidadInicial(2.499)).toBe('2.5');
    expect(cantidadInicial(0)).toBe('');
  });
});
