import { describe, expect, it } from 'vitest';
import { contenidoPresupuesto, type DatosPresupuestoPdf } from './presupuesto-pdf.js';

const vacias = {
  __METODO_PAGO__: '',
  __CONDICION_PAGO__: '',
  __TIEMPO_ENTREGA__: '',
  __FECHA_ENTREGA__: '',
  __VALIDA_HASTA__: '',
  __REF_CLIENTE__: '',
  __REF_PROVEEDOR__: '',
  __PROYECTO__: '',
  __CUENTA_BANCARIA__: '',
  __METODO_ENVIO__: '',
  __ORIGEN__: '',
};
const linea = {
  especial: false,
  nombre: 'Sandía',
  descripcion: null,
  ref: 'P1',
  cantidad: '3',
  precio: '1000',
  descuento: '0',
  iva: '19',
  subtotal: '3000',
  total: '3570',
};
const base: DatosPresupuestoPdf = {
  ref: 'PR2612-0001',
  estadoDolibarr: 1,
  fecha: '2026-12-08',
  finValidez: null,
  cliente: { nombre: 'Cliente', nit: '900' },
  empresa: {
    nombre: 'Emp',
    nit: '1',
    direccion: 'Calle\n1',
    telefono: '',
    ciudad: 'Bogotá',
    pais: '',
  },
  moneda: 'COP',
  lineas: [linea],
  total: '3570',
  variables: vacias,
  notaPublica: null,
  intro: '',
  cierre: '',
  comercial: null,
};

describe('contenidoPresupuesto (pdf_cotizacion_simple)', () => {
  it('sin descuentos no lleva la fila «Descuentos» ni la fecha de validez', () => {
    const c = contenidoPresupuesto(base);
    expect(c.empresa).toEqual(['Emp', 'NIT 1', 'Calle 1', 'Bogotá']);
    expect(c.caja).toEqual([
      ['Para :', 'Cliente'],
      ['Nit :', '900'],
      ['Fecha :', '2026-12-08'],
    ]);
    expect(c.totales).toEqual([
      ['Total Bruto', '3,000.00'],
      ['Subtotal', '3,000.00'],
      ['IVA 19%', '570.00'],
      ['Total a Pagar COP', '3,570.00'],
    ]);
  });

  it('reconstruye el bruto con descuento y salta los títulos de módulos externos', () => {
    const c = contenidoPresupuesto({
      ...base,
      finValidez: '2026-12-31',
      lineas: [
        { ...linea, especial: true, nombre: 'Título' },
        { ...linea, descuento: '10', subtotal: '2700', total: '3213' },
      ],
    });
    expect(c.caja.at(-1)).toEqual(['Válida hasta :', '2026-12-31']);
    expect(c.filas).toEqual([['1', 'P1', 'Sandía', '3.00', '1,000.00', '300.00', '2,700.00']]);
    expect(c.totales.slice(0, 3)).toEqual([
      ['Total Bruto', '3,000.00'],
      ['Descuentos', '300.00'],
      ['Subtotal', '2,700.00'],
    ]);
  });

  it('las condiciones llenas salen salvo si la nota usa la variable', () => {
    const c = contenidoPresupuesto({
      ...base,
      variables: { ...vacias, __CONDICION_PAGO__: '30 días', __METODO_PAGO__: 'Efectivo' },
      notaPublica: '<p>Pago: __CONDICION_PAGO__</p><p>Envío: __METODO_ENVIO__</p>',
      comercial: { nombre: 'Ana', correo: 'ana@x.co', telefono: null },
    });
    expect(c.condiciones).toEqual(['Método de pago: Efectivo.', 'Pago: 30 días']);
    expect(c.firma).toEqual(['Ana', 'ana@x.co']);
  });

  it('Corrige integros: conserva los saltos de la descripción, sin líneas vacías', () => {
    const c = contenidoPresupuesto({
      ...base,
      lineas: [{ ...linea, descripcion: '<p>Caja x 12</p><br>\nMarca Ñandú' }],
    });
    expect(c.filas[0][2]).toBe('Sandía\nCaja x 12\nMarca Ñandú');
  });
});
