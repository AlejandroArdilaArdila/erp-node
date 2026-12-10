import type { UsuarioAutenticado } from '@erp/domain/auth';
import { RecepcionesBodegaService } from './recepciones-bodega.service.js';
import type { LineaRecepcion, RackDePosicion } from './ubicaciones.repositorio.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const recibe = (p: string) => p === 'integrosewm.integrosewm.recepciones';

const linea = (id: number, cantidad: number, almacenada = 0, idLote: number | null = null) =>
  ({
    id,
    idProducto: 100 + id,
    idFactura: 42,
    cantidad,
    almacenada,
    estado: 0,
    idLote,
    fechaIngreso: '2026-12-03 13:16:31',
  }) satisfies LineaRecepcion;

const RACK: RackDePosicion = {
  id: 11,
  idPasillo: 5,
  codigoPasillo: 'A',
  idAlmacen: 2,
  niveles: 4,
  estibas: 10,
};

function crear(opciones: { lineas?: LineaRecepcion[]; existente?: number | null } = {}) {
  const repo = {
    facturasPendientes: vi.fn().mockResolvedValue([
      { idFactura: 42, lineas: 2, unidades: 15, fechaIngreso: '2026-12-03 13:16:31' },
      { idFactura: 43, lineas: 1, unidades: 3, fechaIngreso: '2026-12-03 13:16:35' },
    ]),
    lineasFactura: vi.fn().mockResolvedValue(opciones.lineas ?? [linea(1, 10), linea(2, 5, 0, 9)]),
    racksDePosicion: vi.fn().mockResolvedValue([RACK]),
    ubicacionExistente: vi.fn().mockResolvedValue(opciones.existente ?? null),
    sumarUbicacion: vi.fn(),
    crearUbicacion: vi.fn().mockResolvedValue(77),
    registrarMovimiento: vi.fn(),
    sumarAlmacenada: vi.fn(),
    racksDelPasillo: vi.fn(),
    ubicadoEnRacks: vi.fn(),
  };
  const facturas = {
    // La 43 es de otra entidad: no aparece.
    refsPorIds: vi.fn((ids: number[]) =>
      Promise.resolve(
        new Map(
          ids
            .filter((i) => i === 42)
            .map((i) => [i, { ref: 'SI2610-0001', refProveedor: 'F-1', proveedor: 'Prov' }]),
        ),
      ),
    ),
  };
  const productos = {
    basicosPorIds: vi.fn().mockResolvedValue(
      new Map([
        [101, { ref: 'P1', etiqueta: 'Arroz' }],
        [102, { ref: 'P2', etiqueta: 'Frijol' }],
      ]),
    ),
  };
  const stock = { lotesPorIds: vi.fn().mockResolvedValue(new Map([[9, 'L-9']])) };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 10, 15, 30, 0) };
  return {
    s: new RecepcionesBodegaService(
      repo as never,
      facturas as never,
      productos as never,
      stock as never,
      transacciones as never,
      reloj,
    ),
    repo,
  };
}

describe('recepciones de la bodega', () => {
  it('exige el permiso de recepciones y lista solo facturas de la entidad', async () => {
    const { s } = crear();
    await expect(s.facturasPendientes(USUARIO, () => false)).rejects.toMatchObject(
      e('recepcionar'),
    );
    const lista = await s.facturasPendientes(USUARIO, recibe);
    expect(lista.map((f) => f.ref)).toEqual(['SI2610-0001']);
  });

  it('muestra las líneas con lote y lo pendiente', async () => {
    const { s } = crear({ lineas: [linea(1, 10, 4), linea(2, 5, 0, 9)] });
    const r = await s.recepcion(USUARIO, recibe, 42);
    expect(r.lineas.map((l) => [l.ref, l.lote, l.pendiente, l.completa])).toEqual([
      ['P1', '', 6, false],
      ['P2', 'L-9', 5, false],
    ]);
  });

  it('ubica creando la posición, deja el movimiento de recepción en hora local y completa la línea', async () => {
    const { s, repo } = crear();
    const r = await s.recibir(USUARIO, recibe, 42, {
      asignaciones: [
        { idLinea: 2, idRack: 11, nivel: 1, estiba: 2, cantidad: 5 },
        { idLinea: 1, idRack: 11, nivel: 2, estiba: 1, cantidad: 4 },
      ],
    });
    expect(r).toMatchObject({ unidades: 9, lineasCompletas: 1 });
    expect(repo.crearUbicacion).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ idProducto: 102, idLote: 9, idPasillo: 5, nivel: 1, estiba: 2 }),
    );
    expect(repo.registrarMovimiento).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        idUbicacion: 77,
        tipo: 0,
        cantidad: 5,
        idRackDestino: 11,
        ahora: '2026-12-10 15:30:00',
        idUsuario: 7,
      }),
    );
    expect(repo.sumarAlmacenada).toHaveBeenCalledWith({}, 1, 4, false);
    expect(repo.sumarAlmacenada).toHaveBeenCalledWith({}, 2, 5, true);
  });

  it('suma a la fila del mismo producto y lote en la posición', async () => {
    const { s, repo } = crear({ existente: 55 });
    await s.recibir(USUARIO, recibe, 42, {
      asignaciones: [{ idLinea: 1, idRack: 11, nivel: 1, estiba: 1, cantidad: 3 }],
    });
    expect(repo.sumarUbicacion).toHaveBeenCalledWith({}, 55, 3);
    expect(repo.crearUbicacion).not.toHaveBeenCalled();
  });

  it('rechaza ubicar más de lo pendiente, una posición fuera del rack o una línea ajena', async () => {
    const { s, repo } = crear({ lineas: [linea(1, 10, 8), linea(2, 5, 0, 9)] });
    await expect(
      s.recibir(USUARIO, recibe, 42, {
        asignaciones: [
          { idLinea: 1, idRack: 11, nivel: 1, estiba: 1, cantidad: 2 },
          { idLinea: 1, idRack: 11, nivel: 1, estiba: 2, cantidad: 1 },
        ],
      }),
    ).rejects.toMatchObject(e('2 unidades por ubicar y se asignaron 3'));
    await expect(
      s.recibir(USUARIO, recibe, 42, {
        asignaciones: [{ idLinea: 2, idRack: 11, nivel: 5, estiba: 1, cantidad: 1 }],
      }),
    ).rejects.toMatchObject(e('4 niveles y 10 estibas'));
    await expect(
      s.recibir(USUARIO, recibe, 42, {
        asignaciones: [{ idLinea: 99, idRack: 11, nivel: 1, estiba: 1, cantidad: 1 }],
      }),
    ).rejects.toMatchObject(e('no es de esta factura'));
    await expect(
      s.recibir(USUARIO, recibe, 42, {
        asignaciones: [{ idLinea: 2, idRack: 11, nivel: 1, estiba: 1, cantidad: 1.5 }],
      }),
    ).rejects.toMatchObject(e('número entero'));
    await expect(s.recibir(USUARIO, recibe, 43, { asignaciones: [] })).rejects.toMatchObject(
      e('al menos un producto'),
    );
    expect(repo.crearUbicacion).not.toHaveBeenCalled();
  });

  it('una factura de otra entidad no existe', async () => {
    const { s } = crear();
    await expect(
      s.recibir(USUARIO, recibe, 43, {
        asignaciones: [{ idLinea: 1, idRack: 11, nivel: 1, estiba: 1, cantidad: 1 }],
      }),
    ).rejects.toMatchObject(e('no tiene mercancía'));
  });
});
