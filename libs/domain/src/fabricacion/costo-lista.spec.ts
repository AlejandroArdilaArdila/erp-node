import { Decimal } from '@erp/shared';
import {
  calcularCostoLista,
  type LineaParaCosto,
  type ListaParaCosto,
  type OpcionesCosto,
  precioMinimoProveedor,
} from './costo-lista.js';

/*
 * Vectores generados con el PHP REAL del ERP clásico (Bom::calculateCosts sobre listas armadas en
 * memoria, sin escribir en ninguna base). Regenerar:
 *
 *   php sql/diagnostico/generar-vectores-costo-lista.php > /tmp/vectores-costo-lista.json
 *
 * y pegar la salida en VECTORES (con prettier). Montos: los float de PHP. Los casos "DIFERENCIA"
 * son correcciones a propósito (Corrige Dolibarr) y se comprueban aparte, al final.
 */
type Num = number | string | null;
interface LineaVector {
  producto: number;
  cantidad: string;
  eficiencia: string;
  sublista?: number;
  unidad?: number;
  puesto?: number;
}
interface Caso {
  nombre: string;
  config: { decimalesUnitario: number; decimalesTotal: number; puestos: boolean };
  lista: { cantidad: string; lineas: LineaVector[] };
  resultado: {
    codigo: number;
    total: Num;
    unitario: Num;
    lineas: Array<{ unitario: Num; total: Num }>;
  };
}
interface Vectores {
  catalogo: {
    productos: Record<
      string,
      { tipo: number; costo: string | null; pmp: string | null; duracion: string }
    >;
    proveedores: Record<string, Array<{ unitario: string; descuento: string; activo: number }>>;
    puestos: Record<string, { operario: string | null; maquina: string | null }>;
    listas: Record<string, { cantidad: string; lineas: LineaVector[] }>;
    unidades: Array<[number, string, string, string, number, string]>;
  };
  casos: Caso[];
}

const VECTORES: Vectores = {
  catalogo: {
    productos: {
      '1': { tipo: 0, costo: '1000.5', pmp: '900', duracion: '' },
      '2': { tipo: 0, costo: null, pmp: '1234.56789', duracion: '' },
      '3': { tipo: 0, costo: '0', pmp: '500', duracion: '' },
      '4': { tipo: 0, costo: null, pmp: '0', duracion: '' },
      '5': { tipo: 0, costo: null, pmp: null, duracion: '' },
      '6': { tipo: 0, costo: '10.005', pmp: '0', duracion: '' },
      '7': { tipo: 0, costo: '0.125', pmp: '0', duracion: '' },
      '8': { tipo: 0, costo: '999999', pmp: '1', duracion: '' },
      '21': { tipo: 1, costo: '50000', pmp: '0', duracion: '8h' },
      '22': { tipo: 1, costo: '20000', pmp: '0', duracion: '' },
      '23': { tipo: 1, costo: '30000', pmp: '0', duracion: '30mn' },
      '24': { tipo: 1, costo: null, pmp: '0', duracion: '1d' },
      '25': { tipo: 1, costo: '100', pmp: '0', duracion: '2w' },
      '26': { tipo: 1, costo: '7000', pmp: '0', duracion: '1m' },
      '27': { tipo: 1, costo: '3600', pmp: '0', duracion: 'h' },
    },
    proveedores: {
      '3': [
        { unitario: '800', descuento: '10', activo: 1 },
        { unitario: '750', descuento: '0', activo: 1 },
        { unitario: '100', descuento: '0', activo: 0 },
      ],
      '5': [{ unitario: '333.333', descuento: '0', activo: 1 }],
      '24': [{ unitario: '45000', descuento: '5', activo: 1 }],
      '778': [{ unitario: '12.5', descuento: '0', activo: 1 }],
    },
    puestos: {
      '1': { operario: '15000.5', maquina: '4500.25' },
      '2': { operario: null, maquina: '8000' },
      '3': { operario: null, maquina: null },
    },
    listas: {
      '10': {
        cantidad: '2',
        lineas: [
          { producto: 1, cantidad: '3', eficiencia: '1' },
          { producto: 2, cantidad: '1.5', eficiencia: '0.95' },
        ],
      },
      '11': {
        cantidad: '1',
        lineas: [
          { producto: 8, cantidad: '4', eficiencia: '0.9', sublista: 10 },
          { producto: 4, cantidad: '2', eficiencia: '1' },
          { producto: 1, cantidad: '1', eficiencia: '1' },
        ],
      },
    },
    unidades: [
      [1, 'T', 'WeightUnitton', 'T', 3, 'weight'],
      [2, 'KG', 'WeightUnitkg', 'kg', 0, 'weight'],
      [3, 'G', 'WeightUnitg', 'g', -3, 'weight'],
      [28, 'P', 'Piece', 'p', 0, 'qty'],
      [30, 'S', 'second', 's', 1, 'time'],
      [31, 'MI', 'minute', 'mn', 60, 'time'],
      [32, 'H', 'hour', 'h', 3600, 'time'],
      [33, 'D', 'day', 'd', 86400, 'time'],
      [34, 'W', 'week', 'w', 604800, 'time'],
      [35, 'MO', 'month', 'm', 2629800, 'time'],
      [36, 'Y', 'year', 'y', 31557600, 'time'],
      [37, 'U', 'unidades', 'U', 1, 'weight'],
    ],
  },
  casos: [
    {
      nombre: 'precio de costo y PMP',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 1, cantidad: '2', eficiencia: '1' },
          { producto: 2, cantidad: '3', eficiencia: '1' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 5704.7,
        unitario: 5704.7,
        lineas: [
          { unitario: 1000.5, total: 2001 },
          { unitario: 1234.56789, total: 3703.70367 },
        ],
      },
    },
    {
      nombre: 'merma (eficiencia) con decimales de mercavil',
      config: { decimalesUnitario: 2, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '3',
        lineas: [
          { producto: 1, cantidad: '2', eficiencia: '0.8' },
          { producto: 2, cantidad: '1.333', eficiencia: '0.97' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 4197.83,
        unitario: 1399.28,
        lineas: [
          { unitario: 1000.5, total: 2501.25 },
          { unitario: 1234.56789, total: 1696.5762859484537 },
        ],
      },
    },
    {
      nombre: 'costo 0 o PMP 0: menor precio de proveedor',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '2',
        lineas: [
          { producto: 3, cantidad: '5', eficiencia: '1' },
          { producto: 4, cantidad: '1', eficiencia: '1' },
          { producto: 5, cantidad: '3', eficiencia: '0.9' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 4711.11,
        unitario: 2355.555,
        lineas: [
          { unitario: 720, total: 3600 },
          { unitario: 0, total: 0 },
          { unitario: '333.333', total: 1111.11 },
        ],
      },
    },
    {
      nombre: 'sublista',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 8, cantidad: '3', eficiencia: '1', sublista: 10 },
          { producto: 1, cantidad: '1', eficiencia: '1' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 8426.73,
        unitario: 8426.73,
        lineas: [
          { unitario: 999999, total: 7426.23 },
          { unitario: 1000.5, total: 1000.5 },
        ],
      },
    },
    {
      nombre: 'sublista anidada (3 decimales en totales)',
      config: { decimalesTotal: 3, decimalesUnitario: 5, puestos: true },
      lista: {
        cantidad: '4',
        lineas: [{ producto: 8, cantidad: '2', eficiencia: '0.85', sublista: 11 }],
      },
      resultado: {
        codigo: 1,
        total: 28240.748,
        unitario: 7060.187,
        lineas: [{ unitario: 999999, total: 28240.748235294115 }],
      },
    },
    {
      nombre: 'servicios con puesto de trabajo',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 21, cantidad: '90', eficiencia: '1', unidad: 31, puesto: 1 },
          { producto: 22, cantidad: '2', eficiencia: '1', unidad: 32, puesto: 2 },
          { producto: 23, cantidad: '1', eficiencia: '1', unidad: 33, puesto: 3 },
          { producto: 1, cantidad: '1', eficiencia: '1' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 46251.63,
        unitario: 46251.63,
        lineas: [
          { unitario: 50000, total: 29251.125 },
          { unitario: 20000, total: 16000 },
          { unitario: 30000, total: 0 },
          { unitario: 1000.5, total: 1000.5 },
        ],
      },
    },
    {
      nombre: 'servicios con puesto y el módulo de puestos apagado',
      config: { puestos: false, decimalesUnitario: 5, decimalesTotal: 2 },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 21, cantidad: '90', eficiencia: '1', unidad: 31, puesto: 1 },
          { producto: 22, cantidad: '2', eficiencia: '1', unidad: 32, puesto: 2 },
        ],
      },
      resultado: {
        codigo: 1,
        total: 49375,
        unitario: 49375,
        lineas: [
          { unitario: 50000, total: 9375 },
          { unitario: 20000, total: 40000 },
        ],
      },
    },
    {
      nombre: 'servicios por duración',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 21, cantidad: '4', eficiencia: '1', unidad: 32 },
          { producto: 23, cantidad: '45', eficiencia: '0.5', unidad: 31 },
          { producto: 24, cantidad: '2', eficiencia: '1', unidad: 33 },
          { producto: 25, cantidad: '1', eficiencia: '1', unidad: 35 },
          { producto: 26, cantidad: '3', eficiencia: '1', unidad: 34 },
          { producto: 22, cantidad: '3', eficiencia: '1', unidad: 32 },
          { producto: 27, cantidad: '2', eficiencia: '1', unidad: 32 },
        ],
      },
      resultado: {
        codigo: 1,
        total: 227747.09,
        unitario: 227747.09,
        lineas: [
          { unitario: 50000, total: 25000 },
          { unitario: 30000, total: 45000 },
          { unitario: 42750, total: 85500 },
          { unitario: 100, total: 217.41071428571428 },
          { unitario: 7000, total: 4829.674571927653 },
          { unitario: 20000, total: 60000 },
          { unitario: 3600, total: 7200 },
        ],
      },
    },
    {
      nombre: 'DIFERENCIA servicios con unidad que no es de tiempo',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 21, cantidad: '5', eficiencia: '1', unidad: 37 },
          { producto: 21, cantidad: '5', eficiencia: '1', unidad: 28 },
          { producto: 22, cantidad: '5', eficiencia: '1', unidad: 3, puesto: 1 },
        ],
      },
      resultado: {
        codigo: 1,
        total: -72.57,
        unitario: -72.57,
        lineas: [
          { unitario: 50000, total: 8.680555555555555 },
          { unitario: 50000, total: 0 },
          { unitario: 20000, total: -81.253125 },
        ],
      },
    },
    {
      nombre: 'producto que no existe (como en mercavil)',
      config: { decimalesUnitario: 2, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 1, cantidad: '1', eficiencia: '1' },
          { producto: 777, cantidad: '1', eficiencia: '1' },
          { producto: 778, cantidad: '1', eficiencia: '1' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 1013,
        unitario: 1013,
        lineas: [
          { unitario: 1000.5, total: 1000.5 },
          { unitario: 0, total: 0 },
          { unitario: '12.5', total: 12.5 },
        ],
      },
    },
    {
      nombre: 'redondeo de totales y unitario',
      config: { decimalesUnitario: 2, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '3',
        lineas: [
          { producto: 6, cantidad: '1', eficiencia: '1' },
          { producto: 7, cantidad: '0.1', eficiencia: '1' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 10.02,
        unitario: 3.34,
        lineas: [
          { unitario: 10.005, total: 10.005 },
          { unitario: 0.125, total: 0.0125 },
        ],
      },
    },
    {
      nombre: 'cantidad producida negativa',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: { cantidad: '-2', lineas: [{ producto: 1, cantidad: '1', eficiencia: '1' }] },
      resultado: {
        codigo: 1,
        total: 1000.5,
        unitario: -2001,
        lineas: [{ unitario: 1000.5, total: 1000.5 }],
      },
    },
    {
      nombre: 'cantidad producida cero',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: { cantidad: '0', lineas: [{ producto: 1, cantidad: '1', eficiencia: '1' }] },
      resultado: {
        codigo: 1,
        total: 1000.5,
        unitario: 0,
        lineas: [{ unitario: 1000.5, total: 1000.5 }],
      },
    },
    {
      nombre: 'sin líneas',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: { cantidad: '1', lineas: [] },
      resultado: { codigo: 1, total: 0, unitario: 0, lineas: [] },
    },
    {
      nombre: 'DIFERENCIA servicio sin unidad',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 21, cantidad: '2', eficiencia: '1', puesto: 1 },
          { producto: 21, cantidad: '2', eficiencia: '1' },
        ],
      },
      resultado: {
        codigo: 1,
        total: 42.92,
        unitario: 42.92,
        lineas: [
          { unitario: 50000, total: 32.50125 },
          { unitario: 50000, total: 10.416666666666668 },
        ],
      },
    },
    {
      nombre: 'DIFERENCIA puesto que no existe',
      config: { decimalesUnitario: 5, decimalesTotal: 2, puestos: true },
      lista: {
        cantidad: '1',
        lineas: [
          { producto: 1, cantidad: '1', eficiencia: '1' },
          { producto: 21, cantidad: '1', eficiencia: '1', unidad: 32, puesto: 99 },
          { producto: 2, cantidad: '1', eficiencia: '1' },
        ],
      },
      resultado: {
        codigo: -3,
        total: 1000.5,
        unitario: 0,
        lineas: [
          { unitario: 1000.5, total: 1000.5 },
          { unitario: 50000, total: 0 },
          { unitario: 0, total: 0 },
        ],
      },
    },
  ],
};

const d = (v: string) => Decimal.desdeTexto(v);
const dn = (v: string | null) => (v === null ? null : d(v));
const php = (v: Num) => Decimal.desdeValorPhp(v).toString();
/** Las líneas del PHP son float sin redondear: se comparan a 6 decimales. */
const seis = (v: Decimal) => v.redondear(6).toString();

function linea(l: LineaVector, i: number): LineaParaCosto {
  const c = VECTORES.catalogo;
  const p = c.productos[l.producto];
  const u = c.unidades.find((x) => x[0] === l.unidad);
  const w = l.puesto ? c.puestos[l.puesto] : undefined;
  return {
    id: i + 1,
    producto: p
      ? { tipo: p.tipo, precioCosto: dn(p.costo), pmp: dn(p.pmp), duracion: p.duracion }
      : null,
    precioProveedor: precioMinimoProveedor(
      (c.proveedores[l.producto] ?? [])
        .filter((x) => x.activo === 1)
        .map((x) => ({ unitario: d(x.unitario), descuento: d(x.descuento) })),
    ),
    cantidad: d(l.cantidad),
    eficiencia: d(l.eficiencia),
    idUnidad: l.unidad ?? null,
    unidad: u ? { escala: u[4], tipo: u[5] } : null,
    idSublista: l.sublista ?? null,
    idPuesto: l.puesto ?? null,
    puesto: w ? { tarifaOperario: dn(w.operario), tarifaMaquina: dn(w.maquina) } : null,
  };
}

const lista = (id: number, v: { cantidad: string; lineas: LineaVector[] }): ListaParaCosto => ({
  id,
  cantidad: d(v.cantidad),
  lineas: v.lineas.map(linea),
});

const SUBLISTAS = new Map(
  Object.entries(VECTORES.catalogo.listas).map(([id, v]) => [Number(id), lista(Number(id), v)]),
);

function calcular(c: Caso, cambios: Partial<OpcionesCosto> = {}) {
  return calcularCostoLista(lista(1, c.lista), {
    decimalesUnitario: c.config.decimalesUnitario,
    decimalesTotal: c.config.decimalesTotal,
    puestosActivos: c.config.puestos,
    sublistas: SUBLISTAS,
    ...cambios,
  });
}

const caso = (nombre: string) => VECTORES.casos.find((c) => c.nombre === nombre)!;
const IGUALES = VECTORES.casos.filter((c) => !c.nombre.startsWith('DIFERENCIA'));

describe('calcularCostoLista (Bom::calculateCosts del ERP clásico)', () => {
  it('hay vectores de cada regla', () => {
    expect(IGUALES.length).toBeGreaterThanOrEqual(12);
    expect(VECTORES.casos.length - IGUALES.length).toBe(3);
  });

  it.each(IGUALES.map((c) => [c.nombre, c] as const))('%s', (_n, c) => {
    expect(c.resultado.codigo).toBe(1);
    const r = calcular(c);
    expect(r.costoTotal.toString()).toBe(php(c.resultado.total));
    expect(r.costoUnitario.toString()).toBe(php(c.resultado.unitario));
    expect(r.lineas.map((l) => [l.costoUnitario.toString(), seis(l.costoTotal)])).toEqual(
      c.resultado.lineas.map((l) => [php(l.unitario), seis(Decimal.desdeValorPhp(l.total))]),
    );
  });

  it('origen del costo: precio de costo, PMP, proveedor (costo 0 salta el PMP) o sin costo', () => {
    const r = calcular(caso('costo 0 o PMP 0: menor precio de proveedor'));
    expect(r.lineas.map((l) => l.origen)).toEqual(['proveedor', 'sinCosto', 'proveedor']);
    expect(calcular(caso('precio de costo y PMP')).lineas.map((l) => l.origen)).toEqual([
      'precioCosto',
      'pmp',
    ]);
  });

  it('la línea con sublista usa el costo unitario de la sublista, no el del producto', () => {
    const [l] = calcular(caso('sublista')).lineas;
    expect(l.calculo).toBe('sublista');
    expect(l.costoSublista?.toString()).toBe('2475.41');
    expect(l.costoUnitario.toString()).toBe('999999');
  });

  it('servicios: horas, puesto, duración o cantidad', () => {
    const r = calcular(caso('servicios con puesto de trabajo'));
    expect(r.lineas.map((l) => [l.calculo, l.horas?.toString() ?? null])).toEqual([
      ['puesto', '1.5'],
      ['puesto', '2'],
      ['puesto', '24'],
      ['producto', null],
    ]);
    const s = calcular(caso('servicios por duración'));
    expect(s.lineas.map((l) => l.calculo)).toEqual([
      'duracion',
      'duracion',
      'duracion',
      'duracion',
      'duracion',
      'cantidad',
      'cantidad',
    ]);
  });

  it('el producto que no existe sale con aviso y costo de proveedor si lo tiene', () => {
    const r = calcular(caso('producto que no existe (como en mercavil)'));
    expect(r.lineas.map((l) => l.avisos)).toEqual([
      [],
      ['productoNoEncontrado'],
      ['productoNoEncontrado'],
    ]);
  });

  describe('Corrige Dolibarr (diferencias a propósito con el PHP)', () => {
    it('unidad que no es de tiempo: sin horas (el PHP usa su escala: gramos dan costo negativo)', () => {
      const c = caso('DIFERENCIA servicios con unidad que no es de tiempo');
      expect(php(c.resultado.total)).toBe('-72.57');
      const r = calcular(c);
      expect(r.costoTotal.toString()).toBe('0');
      expect(r.lineas.map((l) => l.avisos)).toEqual([
        ['unidadNoEsDeTiempo'],
        ['unidadNoEsDeTiempo'],
        ['unidadNoEsDeTiempo'],
      ]);
    });

    it('servicio sin unidad: sin horas (el PHP toma la primera fila de llx_c_units)', () => {
      const c = caso('DIFERENCIA servicio sin unidad');
      expect(php(c.resultado.total)).toBe('42.92');
      const r = calcular(c);
      expect(r.costoTotal.toString()).toBe('0');
      expect(r.lineas.every((l) => l.avisos.includes('sinUnidad'))).toBe(true);
    });

    it('puesto que no existe: la línea vale 0 y se calculan las demás (el PHP corta)', () => {
      const c = caso('DIFERENCIA puesto que no existe');
      expect(c.resultado.codigo).toBe(-3);
      expect(php(c.resultado.unitario)).toBe('0');
      const r = calcular(c);
      expect(r.costoTotal.toString()).toBe('2235.07');
      expect(r.costoUnitario.toString()).toBe('2235.07');
      expect(r.lineas[1].avisos).toEqual(['puestoNoEncontrado']);
    });

    it('sublistas en ciclo, sublista inexistente y eficiencia 0: la línea vale 0 con aviso', () => {
      const p1 = { tipo: 0, precioCosto: d('10'), pmp: null, duracion: null };
      const base = {
        precioProveedor: null,
        cantidad: d('1'),
        eficiencia: d('1'),
        idUnidad: null,
        unidad: null,
        idPuesto: null,
        puesto: null,
      };
      const a: ListaParaCosto = {
        id: 100,
        cantidad: d('1'),
        lineas: [
          { ...base, id: 1, producto: p1, idSublista: 101 },
          { ...base, id: 2, producto: p1, idSublista: null },
        ],
      };
      const b: ListaParaCosto = {
        id: 101,
        cantidad: d('1'),
        lineas: [
          { ...base, id: 3, producto: p1, idSublista: 100 },
          { ...base, id: 4, producto: p1, idSublista: null },
        ],
      };
      const opciones: OpcionesCosto = {
        decimalesUnitario: 5,
        decimalesTotal: 2,
        puestosActivos: true,
        sublistas: new Map([
          [100, a],
          [101, b],
        ]),
      };
      const r = calcularCostoLista(a, opciones);
      // B = 0 (ciclo a A) + 10; A = B + 10.
      expect(r.costoTotal.toString()).toBe('20');
      const sinHija = calcularCostoLista(a, { ...opciones, sublistas: new Map() });
      expect(sinHija.lineas[0].avisos).toEqual(['sublistaNoEncontrada']);
      const eficienciaCero = calcularCostoLista(
        { ...a, lineas: [{ ...base, id: 5, producto: p1, idSublista: null, eficiencia: d('0') }] },
        opciones,
      );
      expect(eficienciaCero.lineas[0].avisos).toEqual(['eficienciaCero']);
      expect(eficienciaCero.costoTotal.toString()).toBe('0');
    });
  });
});
