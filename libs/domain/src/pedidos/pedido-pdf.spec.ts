import { Decimal } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import {
  contenidoPedido,
  type DatosPedidoPdf,
  dibujarPedido,
  valorEnLetras,
} from './pedido-pdf.js';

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

const base = (cambios: Partial<DatosPedidoPdf> = {}): DatosPedidoPdf => ({
  ref: 'SO2612-0001',
  fecha: '2026-12-09',
  creacion: '2026-12-10 09:55:12',
  entrega: null,
  empresa: {
    nombre: 'JOSE MARIA S.A.S.',
    nit: '830075637',
    direccion: 'Carrera 8g\n#162-57',
    telefono: '',
    ciudad: 'Bogotá, D.C.',
    pais: 'Colombia',
    correo: 'ventas@ejemplo.co',
    menciones: [],
  },
  cliente: {
    nombre: 'CLIENTE',
    nit: '900',
    telefono: null,
    direccion: null,
    ciudad: 'Tunja',
    pais: 'Colombia',
  },
  lineas: [],
  totalSinIva: '0',
  total: '0',
  formaPago: '',
  medioPago: '',
  variables: { ...vacias },
  notaPublica: null,
  textoLibre: '',
  ...cambios,
});

const linea = (c: Partial<DatosPedidoPdf['lineas'][number]>) => ({
  ref: 'P1',
  nombre: 'Café',
  descripcion: null,
  especial: 0,
  cantidad: '1',
  precio: '100',
  descuento: '0',
  iva: '0',
  subtotal: '100',
  totalIva: '0',
  inc: '0',
  ...c,
});

describe('valorEnLetras (vectores de pdf_orden_venta_simple)', () => {
  it.each([
    ['0', 'Cero pesos m/cte'],
    ['1', 'Un pesos m/cte'],
    ['15.5', 'Quince pesos m/cte con cincuenta cent.'],
    ['21', 'Veintiún pesos m/cte'],
    ['101', 'Ciento un pesos m/cte'],
    ['21000', 'Veintiún mil pesos m/cte'],
    ['1000000', 'Un millón de pesos m/cte'],
    ['1000001', 'Un millón un pesos m/cte'],
    ['2500000.64', 'Dos millones quinientos mil pesos m/cte con sesenta y cuatro cent.'],
    ['101000000', 'Ciento un millones de pesos m/cte'],
    ['1000000000000', 'Un billón de pesos m/cte'],
  ])('%s → %s', (monto, esperado) => {
    expect(valorEnLetras(Decimal.desdeTexto(monto))).toBe(esperado);
  });
});

describe('contenidoPedido', () => {
  it('encabezado, fechas y cliente como integros', () => {
    const c = contenidoPedido(base({ entrega: '2026-12-20' }));
    expect(c.numero).toBe('No. SO2612-0001');
    expect(c.empresa).toEqual([
      'JOSE MARIA S.A.S.',
      'NIT 830075637',
      'Carrera 8g #162-57',
      'Bogotá, D.C. - Colombia',
      'ventas@ejemplo.co',
    ]);
    expect(c.fechas).toEqual([
      ['Fecha', '09/12/2026'],
      ['Generación', '10/12/2026, 09:55'],
      ['Entrega', '20/12/2026'],
    ]);
    expect(c.cliente[2]).toEqual(['Dirección', '', 'Ciudad', 'Tunja - Colombia']);
  });

  it('filas con descuento, regalo e IVA agrupado por tarifa', () => {
    const c = contenidoPedido(
      base({
        lineas: [
          linea({
            cantidad: '12',
            precio: '6200',
            descuento: '10',
            iva: '19',
            subtotal: '66960',
            totalIva: '12722.4',
          }),
          linea({ especial: 99, precio: '0', subtotal: '0' }),
          linea({ iva: '19', subtotal: '10', totalIva: '1.9' }),
        ],
        totalSinIva: '67070',
        total: '79794.3',
      }),
    );
    expect(c.filas[0]).toEqual([
      '1',
      'P1',
      'Café',
      '12.00',
      '6,200.00',
      '7,440.00',
      '66,960.00',
      '79,682.40',
    ]);
    expect(c.filas[1][2]).toBe('REGALO PROMO: Café');
    expect(c.totales).toEqual([
      ['Total Bruto', '67,070.00'],
      ['IVA 19%', '12,724.30'],
      ['Total', '79,794.30'],
    ]);
  });

  it('sin IVA: una fila «IVA» en cero', () => {
    const c = contenidoPedido(base({ lineas: [linea({})], totalSinIva: '100', total: '100' }));
    expect(c.totales).toEqual([
      ['Total Bruto', '100.00'],
      ['IVA', '0.00'],
      ['Total', '100.00'],
    ]);
  });

  it('observaciones: no repite lo que la nota ya usa como variable', () => {
    const c = contenidoPedido(
      base({
        medioPago: 'Efectivo',
        variables: {
          ...vacias,
          __REF_CLIENTE__: 'OC-1',
          __METODO_PAGO__: 'Efectivo',
          __PROYECTO__: 'PJ-1 - Sede',
        },
        notaPublica: '<p>Pedido __REF_CLIENTE__</p>',
        textoLibre: 'Atiende __FROM_NAME__ en __CUENTA_BANCARIA__',
      }),
    );
    expect(c.observaciones).toBe(
      'Proyecto: PJ-1 - Sede\nPedido OC-1\nAtiende JOSE MARIA S.A.S. en __CUENTA_BANCARIA__',
    );
  });

  it('conserva los saltos de línea de la descripción (corrige integros)', () => {
    const c = contenidoPedido(base({ lineas: [linea({ descripcion: 'Caja x 12<br>Marca' })] }));
    expect(c.filas[0][2]).toBe('Café. Caja x 12\nMarca');
  });
});

describe('dibujarPedido', () => {
  it('genera un PDF de varias hojas cuando las líneas no caben', async () => {
    const lineas = Array.from({ length: 60 }, (_, i) => linea({ ref: `P${i}` }));
    const datos = base({ lineas, totalSinIva: '6000', total: '6000' });
    const pdf = await dibujarPedido(contenidoPedido(datos), datos, { papel: 'LETTER', logo: null });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
});
