import type { HttpException } from '@nestjs/common';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { MovimientosStockService } from '@erp/domain/inventario';
import type { TransaccionesLegado } from '@erp/database';
import { describe, expect, it, vi } from 'vitest';
import type { ListasMaterialesEdicionRepositorio } from './listas-materiales-edicion.repositorio.js';
import type { ListasMaterialesService } from './listas-materiales.service.js';
import type {
  LineaProduccionLeida,
  OrdenesFabricacionProduccionRepositorio,
} from './ordenes-fabricacion-produccion.repositorio.js';
import { OrdenesFabricacionProduccionService } from './ordenes-fabricacion-produccion.service.js';
import type { OrdenesFabricacionRepositorio } from './ordenes-fabricacion.repositorio.js';
import type { OrdenesFabricacionService } from './ordenes-fabricacion.service.js';

const ACTOR = { id: 7, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const AHORA = '2026-12-11 10:30:00';

const fila = (f: Partial<LineaProduccionLeida> & { id: number }): LineaProduccionLeida => ({
  rol: 'toconsume',
  posicion: 0,
  idProducto: 6834,
  cantidad: '12',
  sinStock: false,
  idBodega: null,
  idLineaPlaneada: null,
  idMovimiento: null,
  origen: null,
  ...f,
});

/** MO2612-0007 como en mercavil: canasta (6845) a producir, cinta (6834), mimbre (6831) y un servicio (6856). */
const BASE: LineaProduccionLeida[] = [
  fila({ id: 11, rol: 'toproduce', idProducto: 6845, cantidad: '12' }),
  fila({ id: 12, rol: 'toconsume', idProducto: 6834, cantidad: '12' }),
  fila({ id: 13, rol: 'toconsume', idProducto: 6831, cantidad: '24' }),
  fila({ id: 14, rol: 'toconsume', idProducto: 6856, cantidad: '3', sinStock: true }),
];
const PRODUCTOS = [
  { id: 6845, ref: 'CANASTA', tipo: 0 },
  { id: 6834, ref: 'CINTA', tipo: 0 },
  { id: 6831, ref: 'MIMBRE', tipo: 0 },
  { id: 6856, ref: 'ENSAMBLE', tipo: 1 },
].map((p) => ({
  ...p,
  nombre: null,
  porLotes: false,
  esKit: false,
  inventariable: true,
  costo: null,
  pmp: null,
  idBodegaPredeterminada: null,
}));

function crear(
  opciones: {
    estado?: number;
    filas?: LineaProduccionLeida[];
    constantes?: Record<string, string>;
    existencia?: number;
    fallaEnRegistro?: number;
    movimiento?: { idProducto: number; idBodega: number; cantidad: string };
  } = {},
) {
  const log: string[] = [];
  let filas = opciones.filas ?? BASE;
  let n = 0;
  const registrar = vi.fn(async (_tx: unknown, m: { idProducto: number }) => {
    n++;
    if (opciones.fallaEnRegistro === n) throw new Error('falla de stock');
    log.push(`registrar:${m.idProducto}`);
    return 900 + n;
  });
  const movimientos = {
    existencia: vi.fn(async (_tx: unknown, p: number) => {
      log.push(`existencia:${p}`);
      return opciones.existencia ?? 100;
    }),
    bloquearProducto: vi.fn(async (_tx: unknown, p: number) => {
      log.push(`producto:${p}`);
      return { pmp: 0, costo: 0, porLotes: false };
    }),
    registrar,
  };
  const repositorio = {
    bloquear: vi.fn(async (_tx: unknown, id: number) => {
      log.push('orden');
      return { id, ref: 'MO2612-0007', estado: opciones.estado ?? 1, idTercero: null };
    }),
    datosFoto: vi.fn(async () => null),
    cambiarEstado: vi.fn(async () => undefined),
  };
  const produccion = {
    ejecutorLectura: vi.fn(),
    lineas: vi.fn(async () => filas),
    productos: vi.fn(async (_e: unknown, ids: number[]) =>
      PRODUCTOS.filter((p) => ids.includes(p.id)),
    ),
    bodegasExistentes: vi.fn(async (_e: unknown, ids: number[]) => ids),
    insertarRegistrada: vi.fn(
      async (
        _tx: unknown,
        l: { rol: string; idLineaPlaneada: number; cantidad: string; idMovimiento: number | null },
      ) => {
        filas = [
          ...filas,
          fila({
            id: 100 + filas.length,
            rol: l.rol,
            idLineaPlaneada: l.idLineaPlaneada,
            cantidad: l.cantidad,
            idMovimiento: l.idMovimiento,
          }),
        ];
        return 1;
      },
    ),
    movimiento: vi.fn(
      async (
        _tx: unknown,
        _id: number,
      ): Promise<{
        id: number;
        lote: string | null;
        idProducto: number;
        idBodega: number;
        cantidad: string;
      } | null> => (opciones.movimiento ? { id: 1, lote: null, ...opciones.movimiento } : null),
    ),
    borrarLinea: vi.fn(async (_tx: unknown, _id: number) => undefined),
  };
  const ordenes = {
    configuracion: vi.fn(async () => ({})),
    ahora: () => AHORA,
    datosDe: vi.fn(() => ({})),
    registrar: vi.fn(async (..._a: unknown[]) => undefined),
    ficha: vi.fn(async () => ({ id: 7 })),
  };
  const transacciones = {
    ejecutarConBloqueo: vi.fn(async (nombre: string, fn: (tx: unknown) => unknown) => {
      log.push(`candado:${nombre}`);
      return fn('TX');
    }),
  };
  const constantes = {
    valores: vi.fn(async () => new Map(Object.entries(opciones.constantes ?? {}))),
  };
  const servicio = new OrdenesFabricacionProduccionService(
    repositorio as unknown as OrdenesFabricacionRepositorio,
    produccion as unknown as OrdenesFabricacionProduccionRepositorio,
    ordenes as unknown as OrdenesFabricacionService,
    {} as unknown as ListasMaterialesEdicionRepositorio,
    {} as unknown as ListasMaterialesService,
    movimientos as unknown as MovimientosStockService,
    constantes as unknown as ConstantesService,
    transacciones as unknown as TransaccionesLegado,
    { ahora: () => new Date() },
  );
  return { servicio, log, repositorio, produccion, movimientos, ordenes, registrar };
}

const todo = {
  consumos: [
    { idLinea: 12, cantidad: '12', idBodega: 6 },
    { idLinea: 13, cantidad: '24', idBodega: 6 },
    { idLinea: 14, cantidad: '3' },
  ],
  producciones: [{ idLinea: 11, cantidad: '12', idBodega: 6, precio: '83200' }],
};
const estado = async (p: Promise<unknown>) => {
  try {
    await p;
    return 200;
  } catch (e) {
    return (e as HttpException).getStatus();
  }
};

describe('consumirYProducir', () => {
  it('toma el candado de la orden, bloquea la orden y luego existencias y productos en orden de id', async () => {
    const { servicio, log } = crear();
    await servicio.consumirYProducir(ACTOR, 7, todo, true);
    expect(log.slice(0, 8)).toEqual([
      'candado:orden-fabricacion:7',
      'orden',
      // Existencias primero (como sp_pos_crear_ticket_v1), ascendentes; después los productos, ascendentes.
      'existencia:6831',
      'existencia:6834',
      'existencia:6845',
      'producto:6831',
      'producto:6834',
      'producto:6845',
    ]);
    // Los movimientos se escriben después de bloquear, en el orden de las líneas (consumos y luego producción).
    expect(log.slice(8)).toEqual(['registrar:6834', 'registrar:6831', 'registrar:6845']);
  });

  it('un movimiento por cantidad con origen mo, tipos 2 y 3, costo y sin causa; el servicio no mueve stock', async () => {
    const { servicio, registrar, produccion } = crear();
    await servicio.consumirYProducir(ACTOR, 7, todo, true);
    expect(registrar).toHaveBeenCalledTimes(3);
    const llamadas = registrar.mock.calls.map((c) => c[1] as Record<string, unknown>);
    expect(llamadas[0]).toMatchObject({
      idProducto: 6834,
      idAlmacen: 6,
      cantidad: -12,
      precio: 0,
      tipo: 2,
      origen: { tipo: 'mo', id: 7 },
      causa: null,
      etiqueta: 'Producción de MO2612-0007',
      codigo: '20261211-103000',
      fecha: AHORA,
      decimalesPmp: 5,
    });
    expect(llamadas[2]).toMatchObject({ idProducto: 6845, cantidad: 12, precio: 83200, tipo: 3 });
    // 4 filas: 3 consumos (uno del servicio, sin movimiento) y 1 producción.
    expect(produccion.insertarRegistrada).toHaveBeenCalledTimes(4);
    const filaServicio = produccion.insertarRegistrada.mock.calls[2][1];
    expect(filaServicio).toMatchObject({ idProducto: 6856, idBodega: null, idMovimiento: null });
  });

  it('todo completo y cerrar: producida; sin cerrar o parcial: en curso', async () => {
    const a = crear();
    await a.servicio.consumirYProducir(ACTOR, 7, todo, true);
    expect(a.repositorio.cambiarEstado).toHaveBeenCalledWith('TX', 7, 3, 7);
    const b = crear();
    await b.servicio.consumirYProducir(ACTOR, 7, { ...todo, cerrarAutomaticamente: false }, true);
    expect(b.repositorio.cambiarEstado).toHaveBeenCalledWith('TX', 7, 2, 7);
    const c = crear();
    await c.servicio.consumirYProducir(
      ACTOR,
      7,
      { consumos: [{ idLinea: 12, cantidad: '5', idBodega: 6 }] },
      true,
    );
    expect(c.repositorio.cambiarEstado).toHaveBeenCalledWith('TX', 7, 2, 7);
  });

  it('si un movimiento falla, la acción entera falla y no cambia el estado ni escribe filas después', async () => {
    const { servicio, repositorio, produccion } = crear({ fallaEnRegistro: 2 });
    await expect(servicio.consumirYProducir(ACTOR, 7, todo, true)).rejects.toThrow(
      'falla de stock',
    );
    expect(repositorio.cambiarEstado).not.toHaveBeenCalled();
    // La transacción real revierte; aquí se comprueba que no siguió después del error.
    expect(produccion.insertarRegistrada).toHaveBeenCalledTimes(1);
  });

  it('solo con la orden validada o en curso', async () => {
    for (const e of [0, 3, 9]) {
      const { servicio, registrar } = crear({ estado: e });
      expect(await estado(servicio.consumirYProducir(ACTOR, 7, todo, true))).toBe(409);
      expect(registrar).not.toHaveBeenCalled();
    }
  });

  it('sin ninguna cantidad es 400 y la bodega inexistente también', async () => {
    const { servicio } = crear();
    expect(
      await estado(
        servicio.consumirYProducir(
          ACTOR,
          7,
          { consumos: [{ idLinea: 12, cantidad: '0', idBodega: 6 }] },
          true,
        ),
      ),
    ).toBe(400);
    expect(
      await estado(servicio.consumirYProducir(ACTOR, 7, { consumos: [{ idLinea: 12 }] }, true)),
    ).toBe(400);
    expect(await estado(servicio.consumirYProducir(ACTOR, 7, { x: 1 }, true))).toBe(400);
  });

  it('STOCK_DISALLOW_NEGATIVE_TRANSFER: no saca más de lo que hay; sin la constante sí (stock negativo)', async () => {
    const con = crear({ constantes: { STOCK_DISALLOW_NEGATIVE_TRANSFER: '1' }, existencia: 5 });
    expect(await estado(con.servicio.consumirYProducir(ACTOR, 7, todo, true))).toBe(409);
    const sin = crear({ existencia: 5 });
    expect(await estado(sin.servicio.consumirYProducir(ACTOR, 7, todo, true))).toBe(200);
  });

  it('registra el evento de la agenda MRP_MO_PRODUCED, como el clásico', async () => {
    const { servicio, ordenes } = crear();
    await servicio.consumirYProducir(ACTOR, 7, todo, true);
    expect(ordenes.registrar.mock.calls[0][6]).toBe('MRP_MO_PRODUCED');
  });
});

describe('anular un consumo o producción (papelera)', () => {
  const registradas = [
    ...BASE,
    fila({
      id: 30,
      rol: 'consumed',
      idProducto: 6834,
      cantidad: '12',
      idLineaPlaneada: 12,
      idMovimiento: 501,
    }),
    fila({
      id: 31,
      rol: 'produced',
      idProducto: 6845,
      cantidad: '12',
      idLineaPlaneada: 11,
      idMovimiento: 502,
    }),
    fila({ id: 32, rol: 'consumed', idProducto: 6856, cantidad: '3', idLineaPlaneada: 14 }),
  ];

  it('un consumo se revierte con una entrada tipo 3 a precio 0', async () => {
    const { servicio, registrar, produccion } = crear({
      filas: registradas,
      movimiento: { idProducto: 6834, idBodega: 6, cantidad: '-12' },
    });
    await servicio.anular(ACTOR, 7, 30);
    expect(registrar.mock.calls[0][1]).toMatchObject({
      idProducto: 6834,
      idAlmacen: 6,
      cantidad: 12,
      precio: 0,
      tipo: 3,
      origen: { tipo: 'mo', id: 7 },
      etiqueta: 'Cancelación de decremento de stock de producto para producto CINTA',
    });
    expect(produccion.borrarLinea).toHaveBeenCalledWith('TX', 30);
  });

  it('una producción se revierte con una SALIDA tipo 2 (Corrige Dolibarr: no otra entrada)', async () => {
    const { servicio, registrar } = crear({
      filas: registradas,
      movimiento: { idProducto: 6845, idBodega: 6, cantidad: '12' },
    });
    await servicio.anular(ACTOR, 7, 31);
    expect(registrar.mock.calls[0][1]).toMatchObject({ cantidad: -12, tipo: 2, precio: 0 });
  });

  it('un consumo sin movimiento (servicio) solo borra la fila', async () => {
    const { servicio, registrar, produccion } = crear({ filas: registradas });
    await servicio.anular(ACTOR, 7, 32);
    expect(registrar).not.toHaveBeenCalled();
    expect(produccion.borrarLinea).toHaveBeenCalledWith('TX', 32);
  });

  it('bloquea el stock antes de revertir y no anula una línea planeada ni una que no existe', async () => {
    const a = crear({
      filas: registradas,
      movimiento: { idProducto: 6834, idBodega: 6, cantidad: '-12' },
    });
    await a.servicio.anular(ACTOR, 7, 30);
    expect(a.log.slice(0, 5)).toEqual([
      'candado:orden-fabricacion:7',
      'orden',
      'existencia:6834',
      'producto:6834',
      'registrar:6834',
    ]);
    expect(await estado(crear({ filas: registradas }).servicio.anular(ACTOR, 7, 12))).toBe(409);
    expect(await estado(crear({ filas: registradas }).servicio.anular(ACTOR, 7, 999))).toBe(404);
  });

  it('con STOCK_DISALLOW_NEGATIVE_TRANSFER no revierte una producción que ya se vendió', async () => {
    const { servicio, registrar } = crear({
      filas: registradas,
      constantes: { STOCK_DISALLOW_NEGATIVE_TRANSFER: '1' },
      existencia: 4,
      movimiento: { idProducto: 6845, idBodega: 6, cantidad: '12' },
    });
    expect(await estado(servicio.anular(ACTOR, 7, 31))).toBe(409);
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('eliminar una línea planeada desde la producción', () => {
  it('con producción o consumos registrados se rechaza (integros 3a)', async () => {
    const filas = [
      ...BASE,
      fila({ id: 30, rol: 'consumed', idLineaPlaneada: 12, cantidad: '1' }),
      fila({ id: 31, rol: 'produced', idProducto: 6845, idLineaPlaneada: 11, cantidad: '1' }),
    ];
    const { servicio, produccion } = crear({ filas });
    expect(await estado(servicio.eliminarLineaPlaneada(ACTOR, 7, 11))).toBe(409);
    expect(await estado(servicio.eliminarLineaPlaneada(ACTOR, 7, 12))).toBe(409);
    expect(produccion.borrarLinea).not.toHaveBeenCalled();
    expect(await estado(servicio.eliminarLineaPlaneada(ACTOR, 7, 13))).toBe(200);
    expect(produccion.borrarLinea).toHaveBeenCalledWith('TX', 13);
  });
});

describe('cerrar', () => {
  it('exige producción registrada', async () => {
    const sin = crear();
    expect(await estado(sin.servicio.cerrar(ACTOR, 7))).toBe(409);
    const con = crear({
      estado: 2,
      filas: [...BASE, fila({ id: 31, rol: 'produced', idLineaPlaneada: 11, cantidad: '2' })],
    });
    expect(await estado(con.servicio.cerrar(ACTOR, 7))).toBe(200);
    expect(con.repositorio.cambiarEstado).toHaveBeenCalledWith('TX', 7, 3, 7);
  });
});

describe('cancelar devolviendo el stock', () => {
  const registradas = [
    ...BASE,
    fila({ id: 30, rol: 'consumed', idProducto: 6834, idLineaPlaneada: 12, idMovimiento: 501 }),
    fila({ id: 31, rol: 'produced', idProducto: 6845, idLineaPlaneada: 11, idMovimiento: 502 }),
    fila({ id: 32, rol: 'consumed', idProducto: 6856, idLineaPlaneada: 14 }),
  ];
  const movimientos: Record<number, { idProducto: number; idBodega: number; cantidad: string }> = {
    501: { idProducto: 6834, idBodega: 6, cantidad: '-12' },
    502: { idProducto: 6845, idBodega: 6, cantidad: '12' },
  };

  it('revierte todo en una transacción, bloqueando antes de escribir, y deja la orden cancelada', async () => {
    const c = crear({ estado: 2, filas: registradas });
    c.produccion.movimiento.mockImplementation(async (_tx: unknown, idMov: number) => ({
      id: idMov,
      lote: null,
      ...movimientos[idMov],
    }));
    await c.servicio.cancelarDevolviendo(ACTOR, 7);
    expect(c.log).toEqual([
      'candado:orden-fabricacion:7',
      'orden',
      'existencia:6834',
      'existencia:6845',
      'producto:6834',
      'producto:6845',
      'registrar:6834',
      'registrar:6845',
    ]);
    const llamadas = c.registrar.mock.calls.map((x) => x[1] as Record<string, unknown>);
    expect(llamadas[0]).toMatchObject({ cantidad: 12, tipo: 3, precio: 0 });
    expect(llamadas[1]).toMatchObject({ cantidad: -12, tipo: 2, precio: 0 });
    expect(c.produccion.borrarLinea.mock.calls.map((x) => x[1])).toEqual([30, 31, 32]);
    expect(c.repositorio.cambiarEstado).toHaveBeenCalledWith('TX', 7, 9, 7);
    expect(c.ordenes.registrar.mock.calls[0][6]).toBe('MRP_MO_CANCEL');
  });

  it('solo con la orden validada o en curso', async () => {
    expect(await estado(crear({ estado: 3 }).servicio.cancelarDevolviendo(ACTOR, 7))).toBe(409);
  });

  it('un movimiento con lote no se revierte desde la web (409)', async () => {
    const c = crear({
      filas: registradas,
      movimiento: { idProducto: 6834, idBodega: 6, cantidad: '-12' },
    });
    c.produccion.movimiento.mockImplementation(async () => ({
      id: 501,
      lote: 'L-01',
      idProducto: 6834,
      idBodega: 6,
      cantidad: '-12',
    }));
    expect(await estado(c.servicio.anular(ACTOR, 7, 30))).toBe(409);
    expect(c.registrar).not.toHaveBeenCalled();
  });
});

describe('eliminar una línea a producir', () => {
  it('solo las agregadas a mano (origin_type free), como mo_production.php', async () => {
    const filas = [...BASE, fila({ id: 15, rol: 'toproduce', idProducto: 6834, origen: 'free' })];
    const c = crear({ filas });
    expect(await estado(c.servicio.eliminarLineaPlaneada(ACTOR, 7, 11))).toBe(409);
    expect(await estado(c.servicio.eliminarLineaPlaneada(ACTOR, 7, 15))).toBe(200);
  });
});
