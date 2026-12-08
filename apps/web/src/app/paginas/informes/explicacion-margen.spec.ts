import { INFORMES_VENTAS } from './definiciones-ventas';
import {
  barraMargen,
  causasMargen,
  colorMargen,
  type ExplicacionMargen,
  type ResumenMargen,
} from './explicacion-margen.datos';

const resumen = (r: Partial<ResumenMargen> = {}): ResumenMargen => ({
  cantidad: '10',
  venta: '900',
  ventaConIva: '1071',
  iva: '171',
  costo: '880',
  costoUnitario: '88',
  lista: '1000',
  listaUnitario: '100',
  descuentoLinea: '100',
  descuentoPct: '10',
  redondeo: '0',
  descuentoGlobal: '0',
  precioUnitario: '90',
  unitario: {
    descuento: '10',
    conDescuento: '90',
    redondeo: '0',
    iva: '17.1',
    conIva: '107.1',
    descuentoGlobal: '0',
  },
  margen: '2.22',
  margenSinDescuento: '12',
  descuentoMaximo: '12',
  margenMinimo: null,
  descuentoMaximoMinimo: null,
  notasCredito: 0,
  facturas: 2,
  facturasConDescuento: 2,
  facturasDescuentoTotal: 2,
  primera: '2026-11-02',
  ultima: '2026-11-20',
  ...r,
});

const explicacion = (e: Partial<ExplicacionMargen> = {}): ExplicacionMargen => ({
  producto: 'A1 — Arroz',
  cliente: 'Tienda',
  desde: '2026-11-01',
  hasta: '2026-11-30',
  tipo: 'rentabilidad',
  etiqueta: 'Rentabilidad (sobre venta)',
  formula: '(Venta − Costo) ÷ Venta × 100',
  umbralBajo: '5',
  fuente: { clave: 'pmp', etiqueta: 'PMP', descripcion: '' },
  grupo: resumen(),
  promedio: resumen({ listaUnitario: '120' }),
  peores: [],
  ...e,
});

describe('¿Cómo se calculó? (explicación del margen)', () => {
  it('color del encabezado según el margen y el umbral', () => {
    expect(colorMargen(null, '2')).toBe('gris');
    expect(colorMargen('-1', '2')).toBe('rojo');
    expect(colorMargen('1.5', '2')).toBe('amarillo');
    expect(colorMargen('2', '2')).toBe('verde');
  });

  it('causas ordenadas por peso en pesos; las informativas al final', () => {
    const c = causasMargen(
      explicacion({ grupo: resumen({ redondeo: '-3', notasCredito: 1 }) }),
    );
    expect(c[0]).toContain('precio de lista fue');
    expect(c[1]).toContain('descuento de 10,00 %');
    expect(c[1]).toContain('toda la factura');
    expect(c[2]).toContain('subió el cobro');
    expect(c.slice(3).map((t) => t.slice(0, 20))).toEqual([
      'El costo es el PMP a',
      'Hay 1 nota(s) crédit',
    ]);
  });

  it('sin costo: una sola causa', () => {
    expect(causasMargen(explicacion({ grupo: resumen({ margen: null }) }))).toEqual([
      expect.stringContaining('no tiene costo cargado'),
    ]);
  });

  it('barra: con pérdida el costo cubierto es la venta', () => {
    expect(barraMargen(resumen({ venta: '800', costo: '900', lista: '1000' }))).toEqual({
      costo: 80,
      ganancia: 0,
      perdida: 10,
      descuento: 20,
    });
  });

  it('Ventas por producto y Ventas de productos por cliente lo piden con su fila', async () => {
    const post = vi.fn(async () => ({}));
    const api = { post } as never;
    const vp = INFORMES_VENTAS.find((d) => d.clave === 'ventas-productos')!;
    const vm = INFORMES_VENTAS.find((d) => d.clave === 'ventas-productos-mes')!;
    expect(vp.explicar!.campo).toBe('margenPorcentaje');
    expect(vm.explicar!.campo).toBe('rentabilidad');
    await vp.explicar!.pedir(api, { id: 7 }, { fechaDesde: 'x' });
    expect(post).toHaveBeenLastCalledWith('/api/web/informes/ventas/productos/explicar', {
      idProducto: 7,
      parametros: { fechaDesde: 'x' },
    });
    await vm.explicar!.pedir(api, { idProducto: 7, idCliente: 3 }, {});
    expect(post).toHaveBeenLastCalledWith('/api/web/informes/ventas/productos-mes/explicar', {
      idProducto: 7,
      idCliente: 3,
      parametros: {},
    });
  });
});
