import { BadRequestException, ConflictException } from '@nestjs/common';
import { TrasladosService } from './traslados.service.js';

const actor = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

function crear(
  o: { existencias?: Record<string, number>; negativos?: boolean; porLotes?: number[] } = {},
) {
  const orden: string[] = [];
  const repo = {
    productos: vi.fn(async (_t: unknown, ids: number[]) =>
      ids.map((id) => ({
        id,
        ref: `R${id}`,
        nombre: `P${id}`,
        porLotes: (o.porLotes ?? []).includes(id),
      })),
    ),
    siguienteRef: vi.fn(async () => 'TRAS-0000007'),
    crearEncabezado: vi.fn(async () => 70),
    crearLinea: vi.fn(),
    registrarCambios: vi.fn(),
  };
  const bodegas = {
    todas: vi.fn(async () => [
      { id: 2, ref: 'Principal', idPadre: null, estado: 1 },
      { id: 3, ref: 'Norte', idPadre: 2, estado: 2 },
      { id: 4, ref: 'Cerrada', idPadre: null, estado: 0 },
    ]),
  };
  const movimientos = {
    bloquearProducto: vi.fn(async (_t: unknown, id: number) => {
      orden.push(`p${id}`);
      return { pmp: 100, costo: 90, porLotes: false };
    }),
    existencia: vi.fn(
      async (_t: unknown, id: number, b: number) => o.existencias?.[`${id}@${b}`] ?? 0,
    ),
    registrar: vi.fn(async () => 1),
  };
  const servicio = new TrasladosService(
    repo as never,
    bodegas as never,
    movimientos as never,
    { ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX') } as never,
    {
      valores: async () =>
        new Map([['STOCK_DISALLOW_NEGATIVE_TRANSFER', o.negativos === false ? '0' : '1']]),
    } as never,
    { ahora: () => new Date(2026, 11, 1, 12, 0, 0) },
  );
  return { servicio, repo, movimientos, orden };
}

const errorDe = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};

describe('TrasladosService.trasladar', () => {
  it('suma repetidos, bloquea por id y registra salida y entrada al PMP con el traslado como origen', async () => {
    const { servicio, movimientos, orden, repo } = crear({
      existencias: { '9@2': 10, '5@2': 4.000000000000001 },
    });
    const r = await servicio.trasladar(actor, {
      origen: 2,
      destino: 3,
      lineas: [
        { idProducto: 9, cantidad: '1,5' },
        { idProducto: 5, cantidad: 4 },
        { idProducto: 9, cantidad: '0.5' },
      ],
    });
    expect(r).toEqual({ id: 70, ref: 'TRAS-0000007', productos: 2, unidades: '6' });
    expect(orden).toEqual(['p5', 'p9']);
    expect(repo.crearEncabezado).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ unidades: '6', productos: 2 }),
    );
    expect(movimientos.registrar).toHaveBeenNthCalledWith(
      3,
      'TX',
      expect.objectContaining({
        idProducto: 9,
        idAlmacen: 2,
        cantidad: -2,
        precio: 100,
        codigo: 'TRAS-0000007',
        origen: { tipo: 'trasladointerno', id: 70 },
        causa: null,
      }),
    );
    expect(movimientos.registrar).toHaveBeenNthCalledWith(
      4,
      'TX',
      expect.objectContaining({ idAlmacen: 3, cantidad: 2 }),
    );
  });

  it('más de lo que hay → 409 con el detalle, sin escribir (revisado con el producto bloqueado)', async () => {
    const { servicio, repo, movimientos } = crear({ existencias: { '9@2': 1 } });
    const e = await errorDe(
      servicio.trasladar(actor, {
        origen: 2,
        destino: 3,
        lineas: [{ idProducto: 9, cantidad: 2 }],
      }),
    );
    expect(e).toBeInstanceOf(ConflictException);
    expect(JSON.stringify((e as ConflictException).getResponse())).toContain('solo tiene 1');
    expect(movimientos.bloquearProducto).toHaveBeenCalled();
    expect(repo.crearEncabezado).not.toHaveBeenCalled();
  });

  it('sin STOCK_DISALLOW_NEGATIVE_TRANSFER deja el origen en negativo (como Dolibarr)', async () => {
    const { servicio } = crear({ negativos: false });
    await expect(
      servicio.trasladar(actor, {
        origen: 2,
        destino: 3,
        lineas: [{ idProducto: 9, cantidad: 2 }],
      }),
    ).resolves.toMatchObject({ productos: 1 });
  });

  it('productos por lotes, misma bodega, bodega cerrada o cantidad no positiva → error', async () => {
    const { servicio } = crear({ porLotes: [9], existencias: { '9@2': 5 } });
    expect(
      await errorDe(
        servicio.trasladar(actor, {
          origen: 2,
          destino: 3,
          lineas: [{ idProducto: 9, cantidad: 1 }],
        }),
      ),
    ).toBeInstanceOf(ConflictException);
    for (const entrada of [
      { origen: 2, destino: 2, lineas: [{ idProducto: 9, cantidad: 1 }] },
      { origen: 2, destino: 4, lineas: [{ idProducto: 9, cantidad: 1 }] },
      { origen: 2, destino: 3, lineas: [{ idProducto: 9, cantidad: '0' }] },
      { origen: 2, destino: 3, lineas: [] },
    ]) {
      expect(await errorDe(servicio.trasladar(actor, entrada))).toBeInstanceOf(BadRequestException);
    }
  });
});

describe('TrasladosService.anular', () => {
  function conTraslado(o: { estado?: string; correcciones?: string[]; enDestino?: number } = {}) {
    const base = crear({ existencias: { '9@3': o.enDestino ?? 10, '5@3': o.enDestino ?? 10 } });
    Object.assign(base.repo, {
      encabezado: vi.fn(async () => ({
        id: 70,
        ref: 'TRAS-0000007',
        idOrigen: 2,
        idDestino: 3,
        destino: 'Norte',
      })),
      bloquearEncabezado: vi.fn(async () => o.estado ?? 'realizado'),
      correccionesVigentes: vi.fn(async () => o.correcciones ?? []),
      lineas: vi.fn(async () => [
        { idProducto: 9, ref: 'R9', cantidad: '2', pmp: '150.12345678' },
        { idProducto: 5, ref: 'R5', cantidad: '1', pmp: '80' },
      ]),
      marcarAnulado: vi.fn(),
    });
    return base;
  }

  it('devuelve del destino al origen al mismo costo, en orden de id, y lo marca anulado', async () => {
    const { servicio, movimientos, orden, repo } = conTraslado();
    expect(await servicio.anular(actor, 70)).toEqual({ ref: 'TRAS-0000007', productos: 2 });
    expect(orden).toEqual(['p5', 'p9']);
    expect(movimientos.registrar).toHaveBeenNthCalledWith(
      3,
      'TX',
      expect.objectContaining({ idProducto: 9, idAlmacen: 3, cantidad: -2, precio: 150.12345678 }),
    );
    expect(movimientos.registrar).toHaveBeenNthCalledWith(
      4,
      'TX',
      expect.objectContaining({ idAlmacen: 2, cantidad: 2 }),
    );
    expect((repo as unknown as { marcarAnulado: unknown }).marcarAnulado).toHaveBeenCalledWith(
      'TX',
      70,
      4,
      '2026-12-01 12:00:00',
    );
  });

  it('ya anulado, con correcciones o sin existencias en el destino → 409 sin mover nada', async () => {
    for (const o of [
      { estado: 'anulado' },
      { correcciones: ['TRASC-0000001'] },
      { enDestino: 1 },
    ]) {
      const { servicio, movimientos } = conTraslado(o);
      expect(await errorDe(servicio.anular(actor, 70))).toBeInstanceOf(ConflictException);
      expect(movimientos.registrar).not.toHaveBeenCalled();
    }
  });
});
