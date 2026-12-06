import type { Decimal } from '@erp/shared';
import {
  acreditadoPorClave,
  claveLineaNota,
  excesosNota,
  fechaHoraDolibarr,
  type LineaOrigen,
  precioDolibarr,
  restantePorLinea,
} from './nota-credito-proveedor.js';

const origen = (id: number, l: Partial<LineaOrigen>): LineaOrigen => ({
  id,
  idProducto: null,
  descripcion: '',
  precio: '0',
  cantidad: '1',
  tipo: 0,
  ...l,
});
const texto = (m: Map<unknown, Decimal>) => [...m].map(([k, v]) => [k, v.toString()]);

describe('notas crédito de proveedor: lo que queda por acreditar', () => {
  it('clave: el producto, o la descripción y el precio absoluto a 2 decimales', () => {
    expect(claveLineaNota({ idProducto: 15, descripcion: 'x', precio: '-1' })).toBe('p15');
    expect(claveLineaNota({ idProducto: null, descripcion: ' Flete ', precio: '-10000.004' })).toBe(
      claveLineaNota({ idProducto: null, descripcion: 'Flete', precio: '10000' }),
    );
  });

  it('reparte lo acreditado entre las líneas del mismo producto en su orden; títulos fuera', () => {
    const lineas = [
      origen(1, { idProducto: 15, cantidad: '4' }),
      origen(2, { tipo: 9, descripcion: 'Título' }),
      origen(3, { idProducto: 15, cantidad: '6' }),
      origen(4, { descripcion: 'Flete', precio: '10000' }),
    ];
    const acreditado = acreditadoPorClave([
      { idProducto: 15, descripcion: '', precio: '-1', cantidad: '5' },
      { idProducto: null, descripcion: 'Flete', precio: '-10000', cantidad: '1' },
    ]);
    expect(texto(restantePorLinea(lineas, acreditado))).toEqual([
      [1, '0'],
      [3, '5'],
      [4, '0'],
    ]);
  });

  it('excesos: por clave contra la factura menos las otras notas; lo que no está en la factura no se limita', () => {
    const lineas = [origen(1, { idProducto: 15, cantidad: '10', descripcion: 'Gelatina' })];
    const otras = acreditadoPorClave([
      { idProducto: 15, descripcion: '', precio: '-1', cantidad: '7' },
    ]);
    expect(
      excesosNota(lineas, otras, [
        { idProducto: 15, descripcion: 'Gelatina', precio: '-1', cantidad: '3' },
        { idProducto: 99, descripcion: 'Otro', precio: '-1', cantidad: '50' },
      ]),
    ).toEqual([]);
    const [e] = excesosNota(lineas, otras, [
      { idProducto: 15, descripcion: 'Gelatina', precio: '-1', cantidad: '4' },
    ]);
    expect([e?.descripcion, e?.disponible.toString(), e?.pedido.toString()]).toEqual([
      'Gelatina',
      '3',
      '4',
    ]);
  });

  it('formatos de integros: dayhour con AM/PM y price() de es_CO', () => {
    expect(fechaHoraDolibarr('2026-12-06 00:07:00')).toBe('06/12/2026 12:07 AM');
    expect(fechaHoraDolibarr('2026-12-06 12:30:00')).toBe('06/12/2026 12:30 PM');
    expect(fechaHoraDolibarr('2026-12-06 21:44:00')).toBe('06/12/2026 09:44 PM');
    expect(precioDolibarr('4341876.27000000')).toBe('4.341.876,27');
    expect(precioDolibarr('-1000')).toBe('-1.000');
    expect(precioDolibarr('999.5')).toBe('999,50');
  });
});
