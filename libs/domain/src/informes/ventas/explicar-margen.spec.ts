import { Decimal } from '@erp/shared';
import { armarExplicacion, margenPct, precioDesdeMargen } from './explicar-margen.js';
import type { DatosExplicacion, SumasExplicacion } from './explicar-margen.repositorio.js';

const d = (v: string) => Decimal.desdeTexto(v);

const sumas = (s: Partial<SumasExplicacion> = {}): SumasExplicacion => ({
  cantidad: '10.00000000',
  venta: '900.00000000',
  ventaConIva: '1071.00000000',
  costo: '600.00000000',
  lista: '1000.00000000',
  descuentoLinea: '100.00000000',
  descuentoGlobal: '0.00000000',
  notasCredito: 0,
  facturasDescuentoTotal: 1,
  facturasConDescuento: 2,
  facturas: 3,
  primera: '2026-11-02',
  ultima: '2026-11-20',
  producto: 'A1 — Arroz',
  cliente: 'Tienda Uno',
  ...s,
});

const datos = (o: Partial<DatosExplicacion> = {}): DatosExplicacion => ({
  grupo: sumas(),
  promedio: sumas({ cliente: null, venta: '950.00000000' }),
  peores: [],
  participacion: null,
  ...o,
});

const fuente = { clave: 'pmp', etiqueta: 'Costo promedio (PMP)', descripcion: 'El PMP.' };
const armar = (
  dt: DatosExplicacion,
  tipo: 'rentabilidad' | 'utilidad',
  c: Record<string, string> = {},
) =>
  armarExplicacion(dt, {
    desde: '2026-11-01',
    hasta: '2026-11-30',
    tipo,
    fuente,
    constantes: new Map(Object.entries(c)),
  });

describe('margenPct y precioDesdeMargen', () => {
  it('rentabilidad sobre la venta, utilidad sobre el costo; divisor 0 → null', () => {
    expect(margenPct(d('900'), d('600'), 'rentabilidad')).toBe('33.33');
    expect(margenPct(d('900'), d('600'), 'utilidad')).toBe('50');
    expect(margenPct(d('0'), d('600'), 'rentabilidad')).toBeNull();
    expect(margenPct(d('900'), d('0'), 'utilidad')).toBeNull();
  });

  it('el precio que da el margen pedido', () => {
    expect(precioDesdeMargen(d('60'), d('20'), 'rentabilidad')!.toString()).toBe('75');
    expect(precioDesdeMargen(d('60'), d('20'), 'utilidad')!.toString()).toBe('72');
    expect(precioDesdeMargen(d('60'), d('100'), 'rentabilidad')).toBeNull();
    expect(precioDesdeMargen(d('0'), d('20'), 'utilidad')).toBeNull();
  });
});

describe('armarExplicacion', () => {
  it('resume lo vendido, el costo, el descuento y el descuento máximo', () => {
    const e = armar(datos(), 'rentabilidad', { PRECIOS_MARGEN_MINIMO: '20' });
    expect(e).toMatchObject({
      producto: 'A1 — Arroz',
      cliente: 'Tienda Uno',
      etiqueta: 'Rentabilidad (sobre venta)',
      formula: '(Venta − Costo) ÷ Venta × 100',
      umbralBajo: '2',
      fuente,
    });
    expect(e.grupo).toMatchObject({
      iva: '171',
      costoUnitario: '60',
      listaUnitario: '100',
      precioUnitario: '90',
      descuentoPct: '10',
      redondeo: '0',
      margen: '33.33',
      margenSinDescuento: '40',
      descuentoMaximo: '40',
      margenMinimo: '20',
      descuentoMaximoMinimo: '25',
      unitario: {
        descuento: '10',
        conDescuento: '90',
        redondeo: '0',
        iva: '17.1',
        conIva: '107.1',
      },
    });
    expect(e.promedio!.margen).toBe('36.84');
  });

  it('utilidad: sobre el costo; sin margen mínimo configurado no lo calcula', () => {
    const e = armar(datos(), 'utilidad', { INFORMES_MARGEN_UMBRAL_BAJO: '5' });
    expect(e.umbralBajo).toBe('5');
    expect(e.grupo).toMatchObject({
      margen: '50',
      margenSinDescuento: '66.67',
      descuentoMaximo: '40',
      margenMinimo: null,
      descuentoMaximoMinimo: null,
    });
  });

  it('el redondeo del POS es lo que falta entre lista − descuento y lo cobrado', () => {
    const e = armar(datos({ grupo: sumas({ venta: '899.50000000' }) }), 'rentabilidad');
    expect(e.grupo!.redondeo).toBe('0.5');
  });

  it('sin ventas: grupo null y sin producto', () => {
    const e = armar(datos({ grupo: null, promedio: null }), 'rentabilidad');
    expect(e.grupo).toBeNull();
    expect(e.producto).toBe('');
  });

  it('producto por cuenta de terceros: la fuente es la participación del almacén', () => {
    const e = armar(datos({ participacion: '12.5' }), 'rentabilidad');
    expect(e.fuente.clave).toBe('participacion');
    expect(e.fuente.etiqueta).toBe('Participación del almacén: 12,5 % de la venta');
  });
});
