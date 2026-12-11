import { Decimal } from '@erp/shared';
import { type DetalleEntrega, type Entrega } from './dotacion-actas.reglas.js';
import {
  type ContextoRegistro,
  planRegistro,
  claveStock,
  diferenciasStock,
  productoPara,
} from './dotacion-entregas.reglas.js';

const D = (v: string) => Decimal.desdeTexto(v);

const entrega = (e: Partial<Entrega> = {}): Entrega => ({
  rowid: 10,
  fk_periodo: 1,
  fk_user: 3,
  nombre: 'Ana Gómez',
  cedula: '123',
  cargo: 'AUXILIAR',
  fk_grupo: 1,
  grupo: 'Operativos',
  forma_entrega: 'FISICA',
  forma_label: 'Física',
  estado: 'PENDIENTE',
  estado_label: 'Pendiente',
  fecha_entrega: null,
  entregado_por: '',
  fk_emisor: null,
  emisor: null,
  referencia: null,
  valor: '0',
  motivo: null,
  observaciones: null,
  elementos: 'Camisa x3 (M)',
  sin_medida: 0,
  tiene_acta: 0,
  acta_firmada: 0,
  devoluciones: '',
  fk_entrepot: null,
  bodega: '',
  ...e,
});

const det = (d: Partial<DetalleEntrega> = {}): DetalleEntrega => ({
  rowid: 31,
  label: 'Camisa',
  tipo: 'LEY',
  tipo_medida: 'CAMISA',
  tipo_medida_label: 'Camisa',
  medida: 'M',
  cantidad: 3,
  entregado: 0,
  fk_elemento: 4,
  fk_product: null,
  producto_ref: '',
  devuelto: 0,
  ...d,
});

const contexto = (c: Partial<ContextoRegistro> = {}): ContextoRegistro => ({
  entrega: entrega(),
  detalle: [det()],
  hoy: '2026-04-20',
  idAutor: 9,
  yaMovida: false,
  inventario: {
    activo: true,
    bodegaDefecto: 1,
    bodegas: [1, 2],
    productos: new Map([
      [
        4,
        [
          { medida: 'M', fk_product: 50, ref: 'CAM-M', label: 'Camisa M' },
          { medida: 'L', fk_product: 51, ref: 'CAM-L', label: 'Camisa L' },
        ],
      ],
    ]),
  },
  emisores: [7],
  ...c,
});

describe('dotación: inventario', () => {
  it('productoPara: la talla, la de cualquier talla, 0 sin productos y -1 si falta', () => {
    const prods = [
      { medida: 'M', fk_product: 50, ref: 'A', label: 'A' },
      { medida: '', fk_product: 60, ref: 'B', label: 'B' },
    ];
    expect(productoPara(prods, 'm')).toBe(50);
    expect(productoPara(prods, 'XL')).toBe(60);
    expect(productoPara([], 'M')).toBe(0);
    expect(productoPara([prods[0]], 'L')).toBe(-1);
  });

  it('diferenciasStock: solo lo que falta mover, ordenado por producto', () => {
    const actual = new Map([
      [claveStock(51, 1), D('-3')],
      [claveStock(50, 1), D('-2')],
    ]);
    const deseado = new Map([
      [claveStock(50, 1), D('-2')],
      [claveStock(52, 1), D('-1')],
    ]);
    expect(
      diferenciasStock(actual, deseado).map((x) => [x.producto, x.bodega, x.cantidad.toString()]),
    ).toEqual([
      [51, 1, '3'],
      [52, 1, '-1'],
    ]);
  });
});

describe('dotación: registro de una entrega', () => {
  it('física con inventario: saca el producto de cada talla y guarda la talla en la ficha', () => {
    const r = planRegistro(
      {
        estado: 'ENTREGADO',
        fecha_entrega: '2026-04-20',
        detalle: [{ rowid: 31, entregado: 1, cantidad: 2, medida: 'l' }],
      },
      contexto(),
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.valor.cambios).toMatchObject({
      estado: 'ENTREGADO',
      fechaEntrega: '2026-04-20',
      fkUserEntrega: 9,
      fkEntrepot: 1,
      valor: '0',
    });
    expect(r.valor.detalle).toEqual([
      { det: 31, entregado: true, cantidad: 2, medida: 'L', producto: 51 },
    ]);
    expect(r.valor.medidas).toEqual([['CAMISA', 'L']]);
    expect(
      [...(r.valor.deseado ?? new Map<string, Decimal>())].map(([k, v]) => [k, v.toString()]),
    ).toEqual([['51|1', '-2']]);
  });

  it('de nuevo pendiente con inventario movido: lo deseado queda vacío (se devuelve todo)', () => {
    const r = planRegistro(
      { estado: 'PENDIENTE' },
      contexto({ entrega: entrega({ estado: 'ENTREGADO' }), yaMovida: true }),
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.valor.deseado?.size).toBe(0);
    expect(r.valor.limpiarProductos).toBe(true);
    expect(r.valor.cambios).toMatchObject({ estado: 'PENDIENTE', fechaEntrega: null });
  });

  it('errores: fecha futura, sin talla, talla sin producto, bodega cerrada, devoluciones', () => {
    const ok = { estado: 'ENTREGADO', fecha_entrega: '2026-04-20' };
    const err = (d: Record<string, unknown>, c = contexto()) => {
      const r = planRegistro(d, c);
      return r.ok ? null : r.error;
    };
    expect(err({ ...ok, fecha_entrega: '2026-04-21' })).toBe(
      'La fecha de entrega no puede ser futura.',
    );
    expect(err({ ...ok, detalle: [{ rowid: 31, entregado: 1, medida: '' }] })).toBe(
      'Falta la talla de Camisa.',
    );
    expect(err({ ...ok, detalle: [{ rowid: 31, entregado: 1, medida: 'XL' }] })).toContain(
      'No hay producto del inventario para Camisa talla XL',
    );
    expect(
      err({ ...ok, fk_entrepot: 8, detalle: [{ rowid: 31, entregado: 1, medida: 'M' }] }),
    ).toBe('La bodega elegida no existe o está cerrada.');
    expect(err({ ...ok, detalle: [{ rowid: 31, entregado: 0 }] })).toBe(
      'Marca al menos un elemento entregado.',
    );
    expect(err({ estado: 'NO_ENTREGADO', motivo: 'no' })).toBe('Escribe por qué no se entregó.');
    expect(err(ok, contexto({ entrega: entrega({ devoluciones: '1 Camisa' }) }))).toContain(
      'tiene devoluciones registradas',
    );
  });

  it('vale o tarjeta: emisor activo y valor positivo; sin tocar el inventario', () => {
    const c = contexto({ entrega: entrega({ forma_entrega: 'TARJETA' }), detalle: [] });
    const r = planRegistro(
      {
        estado: 'ENTREGADO',
        fecha_entrega: '2026-04-20',
        fk_emisor: 7,
        valor: '150000.004',
        referencia: ' 99 ',
      },
      c,
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.valor.cambios).toMatchObject({ fkEmisor: 7, valor: '150000', referencia: '99' });
    expect(r.valor.deseado).toBeNull();
    const sinEmisor = planRegistro(
      { estado: 'ENTREGADO', fecha_entrega: '2026-04-20', valor: 1 },
      c,
    );
    expect(sinEmisor).toEqual({ ok: false, error: 'Elige el emisor de la tarjeta.' });
  });
});
