import type { FilaProductoOrden } from './compras-api';
import {
  cambiosPedido,
  filaPedido,
  margenPedido,
  recalcular,
  totalConIva,
} from './pedido-linea-logica';

const BASE: FilaProductoOrden = {
  id: 5,
  ref: '3034',
  nombre: 'Leche',
  codigosBarras: ['770'],
  enLinea: true,
  delProveedor: true,
  seCompra: true,
  rotacion: '42.5',
  tendencia: 'alza',
  urgencia: 'critico',
  diasStock: 4,
  stock: '6',
  enCamino: '0',
  sugerida: '48',
  ventaSinIva: '10000',
  ventaConIva: '11900',
  iva: '19',
  especiales: '0',
  precioCompra: '7500',
  fuentePrecio: 'tarifa',
  fechaPrecio: null,
  cantidadMinima: '1',
  otrosProveedores: [],
  margen: '25',
  enOrden: null,
};

describe('grilla de pedido por línea', () => {
  it('margen como el servidor, con el negociado si lo hay', () => {
    const f = filaPedido(BASE, 'rentabilidad');
    expect(f.margenN).toBe(25);
    expect(margenPedido({ ...f, negociado: '8000' }, 'rentabilidad')).toBe(20);
    expect(margenPedido({ ...f, especiales: '500' }, 'utilidad')).toBe(25);
    expect(margenPedido({ ...f, precioCompra: null }, 'rentabilidad')).toBeNull();
  });

  it('precarga lo que ya está en la orden; un precio distinto se toma como negociado', () => {
    const f = filaPedido(
      { ...BASE, enOrden: { idLinea: 9, cantidad: '3.00000000', precio: '7000.00000000' } },
      'rentabilidad',
    );
    expect(f).toMatchObject({ pedir: '3', negociado: '7000', subtotalN: 21000 });
    expect(
      filaPedido({ ...BASE, enOrden: { idLinea: 9, cantidad: '2', precio: '7500.00' } }, 'utilidad')
        .negociado,
    ).toBe('');
  });

  it('total con IVA de lo escrito (el total virtual de la orden)', () => {
    const t = 'rentabilidad' as const;
    const a = recalcular({ ...filaPedido({ ...BASE, id: 1, iva: '19' }, t), pedir: '2' }, t);
    const b = recalcular({ ...filaPedido({ ...BASE, id: 2, iva: '0' }, t), pedir: '1,5' }, t);
    const sin = filaPedido({ ...BASE, id: 3 }, t);
    expect(totalConIva([a, b, sin])).toBe(
      Math.round((a.subtotalN * 1.19 + b.subtotalN) * 100) / 100,
    );
    expect(totalConIva([sin])).toBe(0);
  });

  it('solo envía lo que cambió; vaciar lo que estaba en la orden lo quita (cantidad 0)', () => {
    const t = 'rentabilidad' as const;
    const sinCambio = filaPedido({ ...BASE, id: 1 }, t);
    const nueva = recalcular({ ...filaPedido({ ...BASE, id: 2 }, t), pedir: '12,5' }, t);
    const enOrden = filaPedido(
      { ...BASE, id: 3, enOrden: { idLinea: 9, cantidad: '4', precio: '7500' } },
      t,
    );
    const quitada = { ...enOrden, id: 4, pedir: '' };
    const negociada = { ...enOrden, id: 5, negociado: '7000' };
    expect(cambiosPedido([sinCambio, nueva, enOrden, quitada, negociada])).toEqual([
      { idProducto: 2, cantidad: '12.5', precioNegociado: null },
      { idProducto: 4, cantidad: '0', precioNegociado: null },
      { idProducto: 5, cantidad: '4', precioNegociado: '7000' },
    ]);
  });
});
