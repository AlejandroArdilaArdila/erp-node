import { Decimal } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { EN_CURSO, PRODUCIDA } from './orden-fabricacion-reglas.js';
import {
  codigoPorDefecto,
  costoSugerido,
  ErrorProduccion,
  type LineaPlaneadaProduccion,
  type LineaRegistradaProduccion,
  type OpcionesProduccion,
  pendiente,
  planificarOperaciones,
  type ProductoProduccion,
  reversaDe,
  estadoTrasProducir,
} from './orden-fabricacion-produccion-reglas.js';

const OPCIONES: OpcionesProduccion = {
  moduloLotes: false,
  kitsMueven: false,
  serviciosConStock: false,
  nuncaMasDeLoPrevisto: false,
  decimalesUnitario: 2,
  puedeFijarCosto: true,
};
const producto = (id: number, extra: Partial<ProductoProduccion> = {}): ProductoProduccion => ({
  id,
  ref: `P${id}`,
  tipo: 0,
  porLotes: false,
  esKit: false,
  inventariable: true,
  ...extra,
});
const PRODUCTOS = new Map([
  [6845, producto(6845)],
  [6834, producto(6834)],
  [6856, producto(6856, { tipo: 1 })],
  [7000, producto(7000, { porLotes: true })],
  [7001, producto(7001, { esKit: true })],
]);
const plan = (
  id: number,
  rol: 'toconsume' | 'toproduce',
  idProducto: number,
  cantidad: string,
  sinStock = false,
): LineaPlaneadaProduccion => ({ id, rol, idProducto, cantidad, sinStock });
// MO2612-0001 de mercavil (12 canastas): una línea a producir y dos a consumir (producto y servicio).
const PLANEADAS = [
  plan(11, 'toproduce', 6845, '12'),
  plan(12, 'toconsume', 6834, '12'),
  plan(18, 'toconsume', 6856, '3', true),
];
const hecha = (
  id: number,
  rol: 'consumed' | 'produced',
  idLineaPlaneada: number,
  cantidad: string,
): LineaRegistradaProduccion => ({
  id,
  rol,
  idProducto: 1,
  cantidad,
  idLineaPlaneada,
  idBodega: 6,
  idMovimiento: 1,
});
const item = (
  idLinea: number,
  cantidad: string,
  idBodega: number | null = 6,
  precio: string | null = null,
) => ({
  idLinea,
  cantidad,
  idBodega,
  precio,
});
const falla = (f: () => unknown, tipo: 'datos' | 'conflicto', texto: RegExp) => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ErrorProduccion);
    expect((e as ErrorProduccion).tipo).toBe(tipo);
    expect((e as Error).message).toMatch(texto);
    return;
  }
  throw new Error('No falló');
};

describe('planificarOperaciones (confirm_consumeorproduce)', () => {
  it('consumos primero y luego producciones; el servicio solo registra la fila', () => {
    const ops = planificarOperaciones(
      {
        consumos: [item(18, '3', null), item(12, '12')],
        producciones: [item(11, '12', 6, '83200')],
      },
      PLANEADAS,
      [],
      PRODUCTOS,
      OPCIONES,
    );
    expect(ops.map((o) => [o.rol, o.idLinea, o.moverStock, o.idBodega])).toEqual([
      ['consumed', 12, true, 6],
      ['consumed', 18, false, null],
      ['produced', 11, true, 6],
    ]);
    expect(ops[2].precio.toString()).toBe('83200');
    expect(ops[0].precio.toString()).toBe('0');
  });

  it('ignora las cantidades en 0, como el clásico', () => {
    const ops = planificarOperaciones(
      { consumos: [item(12, '0')], producciones: [item(11, '0.00')] },
      PLANEADAS,
      [],
      PRODUCTOS,
      OPCIONES,
    );
    expect(ops).toEqual([]);
  });

  it('pide la bodega si mueve stock', () => {
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(12, '1', null)], producciones: [] },
          PLANEADAS,
          [],
          PRODUCTOS,
          OPCIONES,
        ),
      'datos',
      /Falta la bodega de P6834/,
    );
  });

  it('una línea que no es del rol pedido o llega dos veces se rechaza', () => {
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(11, '1')], producciones: [] },
          PLANEADAS,
          [],
          PRODUCTOS,
          OPCIONES,
        ),
      'datos',
      /no es una línea a consumir/,
    );
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(12, '1'), item(12, '2')], producciones: [] },
          PLANEADAS,
          [],
          PRODUCTOS,
          OPCIONES,
        ),
      'datos',
      /dos veces/,
    );
  });

  it('un consumo negativo devuelve material; una producción negativa se rechaza (Corrige Dolibarr)', () => {
    const ops = planificarOperaciones(
      { consumos: [item(12, '-2')], producciones: [] },
      PLANEADAS,
      [],
      PRODUCTOS,
      OPCIONES,
    );
    expect(ops[0].cantidad.toString()).toBe('-2');
    falla(
      () =>
        planificarOperaciones(
          { consumos: [], producciones: [item(11, '-1')] },
          PLANEADAS,
          [],
          PRODUCTOS,
          OPCIONES,
        ),
      'datos',
      /papelera/,
    );
  });

  it('rechaza cantidades mal escritas y costos negativos', () => {
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(12, '1e3')], producciones: [] },
          PLANEADAS,
          [],
          PRODUCTOS,
          OPCIONES,
        ),
      'datos',
      /Cantidad/,
    );
    falla(
      () =>
        planificarOperaciones(
          { consumos: [], producciones: [item(11, '1', 6, '-5')] },
          PLANEADAS,
          [],
          PRODUCTOS,
          OPCIONES,
        ),
      'datos',
      /Costo de P6845/,
    );
  });

  it('sin bom.read el costo es 0 (el clásico no manda precio) y con él se redondea a 2 decimales', () => {
    const sin = planificarOperaciones(
      { consumos: [], producciones: [item(11, '1', 6, '10.005')] },
      PLANEADAS,
      [],
      PRODUCTOS,
      { ...OPCIONES, puedeFijarCosto: false },
    );
    expect(sin[0].precio.toString()).toBe('0');
    const con = planificarOperaciones(
      { consumos: [], producciones: [item(11, '1', 6, '10.005')] },
      PLANEADAS,
      [],
      PRODUCTOS,
      OPCIONES,
    );
    // price2num(10.005, 'MU') = 10.01 (round de PHP: la mitad se aleja de cero).
    expect(con[0].precio.toString()).toBe('10.01');
  });

  it('productos por lotes o kits se rechazan con 409 solo si el clásico los trataría distinto', () => {
    const planes = [
      ...PLANEADAS,
      plan(20, 'toconsume', 7000, '1'),
      plan(21, 'toconsume', 7001, '1'),
    ];
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(20, '1')], producciones: [] },
          planes,
          [],
          PRODUCTOS,
          { ...OPCIONES, moduloLotes: true },
        ),
      'conflicto',
      /lotes/,
    );
    // Sin el módulo de lotes el clásico ignora tobatch (mercavil): se mueve como cualquier producto.
    expect(
      planificarOperaciones(
        { consumos: [item(20, '1')], producciones: [] },
        planes,
        [],
        PRODUCTOS,
        OPCIONES,
      ),
    ).toHaveLength(1);
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(21, '1')], producciones: [] },
          planes,
          [],
          PRODUCTOS,
          { ...OPCIONES, kitsMueven: true },
        ),
      'conflicto',
      /kit/,
    );
  });

  it('MRP_NEVER_CONSUME_MORE_THAN_EXPECTED: no consume una línea ya completa', () => {
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(12, '1')], producciones: [] },
          PLANEADAS,
          [hecha(30, 'consumed', 12, '12')],
          PRODUCTOS,
          { ...OPCIONES, nuncaMasDeLoPrevisto: true },
        ),
      'conflicto',
      /no deja consumir más/,
    );
    // Sin la constante se puede consumir de más (el clásico no lo impide).
    expect(
      planificarOperaciones(
        { consumos: [item(12, '1')], producciones: [] },
        PLANEADAS,
        [hecha(30, 'consumed', 12, '12')],
        PRODUCTOS,
        OPCIONES,
      ),
    ).toHaveLength(1);
  });

  it('servicios que mueven stock (STOCK_SUPPORTS_SERVICES) no se soportan', () => {
    falla(
      () =>
        planificarOperaciones(
          { consumos: [item(18, '3', null)], producciones: [] },
          PLANEADAS,
          [],
          PRODUCTOS,
          { ...OPCIONES, serviciosConStock: true },
        ),
      'conflicto',
      /servicios/,
    );
  });
});

describe('pendiente y estado tras producir (autoclose de mo_production.php)', () => {
  it('pendiente = max(0, cantidad − hecho)', () => {
    expect(pendiente('12', Decimal.desdeTexto('4.5')).toString()).toBe('7.5');
    expect(pendiente('12', Decimal.desdeTexto('15')).toString()).toBe('0');
  });

  it('producida solo si cerrar y todas las líneas alcanzaron su cantidad', () => {
    const todo = [
      hecha(30, 'consumed', 12, '12'),
      hecha(31, 'consumed', 18, '3'),
      hecha(32, 'produced', 11, '12'),
    ];
    expect(estadoTrasProducir(PLANEADAS, todo, true)).toBe(PRODUCIDA);
    expect(estadoTrasProducir(PLANEADAS, todo, false)).toBe(EN_CURSO);
    // Vector de MO2612-0002: consumió 100 de 200 y produjo 100 de 200 -> en curso.
    const parcial = [
      hecha(30, 'consumed', 12, '6'),
      hecha(31, 'consumed', 18, '3'),
      hecha(32, 'produced', 11, '12'),
    ];
    expect(estadoTrasProducir(PLANEADAS, parcial, true)).toBe(EN_CURSO);
    // Se puede pasar de lo previsto (12.5 de 12): cuenta como completo.
    expect(estadoTrasProducir(PLANEADAS, [...todo, hecha(33, 'consumed', 12, '0.5')], true)).toBe(
      PRODUCIDA,
    );
  });

  it('las líneas de productos con stockable_product = 0 no cuentan para cerrar', () => {
    const sinServicio = [hecha(30, 'consumed', 12, '12'), hecha(32, 'produced', 11, '12')];
    expect(estadoTrasProducir(PLANEADAS, sinServicio, true)).toBe(EN_CURSO);
    expect(estadoTrasProducir(PLANEADAS, sinServicio, true, new Set([6856]))).toBe(PRODUCIDA);
  });
});

describe('reversa (Mo::deleteLine + revertirProduccion de integros)', () => {
  it('el consumo se revierte con una entrada tipo 3; la producción con una SALIDA tipo 2', () => {
    const consumo = reversaDe('consumed', Decimal.desdeTexto('12'), 'CINTA');
    expect(consumo.cantidad.toString()).toBe('12');
    expect(consumo.tipo).toBe(3);
    expect(consumo.etiqueta).toBe(
      'Cancelación de decremento de stock de producto para producto CINTA',
    );
    expect(consumo.codigo).toBe('Aumento de stock');
    const produccion = reversaDe('produced', Decimal.desdeTexto('12'), 'CANASTA');
    // Corrige Dolibarr: el núcleo la revertía con otra entrada (duplicaba el stock).
    expect(produccion.cantidad.toString()).toBe('-12');
    expect(produccion.tipo).toBe(2);
    expect(produccion.codigo).toBe('Disminución de stock');
  });

  it('un consumo negativo (material devuelto) se revierte con una salida', () => {
    const r = reversaDe('consumed', Decimal.desdeTexto('-2'), 'X');
    expect(r.cantidad.toString()).toBe('-2');
    expect(r.tipo).toBe(2);
  });
});

describe('costo sugerido de lo producido', () => {
  const base = {
    desmontaje: false,
    cantidadOrden: '7',
    aConsumir: [
      { cantidad: '20', costo: '3.5' },
      { cantidad: '5', costo: '2' },
      { cantidad: '3', costo: '0.3333' },
      { cantidad: '1', costo: '1.005' },
      { cantidad: '9', costo: null },
    ],
    costoLista: '99',
    costoProducto: '50',
    pmpProducto: '40',
    decimalesUnitario: 2,
  };
  it('suma de (cantidad × costo / cantidad de la orden) por línea, a 2 decimales (vector PHP: 11.71)', () => {
    expect(costoSugerido(base).toString()).toBe('11.71');
  });
  it('sin costo en las líneas: costo de la lista, luego cost_price y luego PMP', () => {
    const sinLineas = { ...base, aConsumir: [] };
    expect(costoSugerido(sinLineas).toString()).toBe('99');
    expect(costoSugerido({ ...sinLineas, costoLista: null }).toString()).toBe('50');
    expect(costoSugerido({ ...sinLineas, costoLista: null, costoProducto: '0' }).toString()).toBe(
      '40',
    );
    expect(
      costoSugerido({
        ...sinLineas,
        costoLista: null,
        costoProducto: null,
        pmpProducto: null,
      }).toString(),
    ).toBe('0');
  });
  it('un desmontaje no sugiere costo', () => {
    expect(costoSugerido({ ...base, desmontaje: true }).toString()).toBe('0');
  });
});

describe('textos por defecto', () => {
  it('código AAAAMMDD-HHMMSS (dayhourlog)', () => {
    expect(codigoPorDefecto('2026-12-10 14:05:09')).toBe('20261210-140509');
  });
});
