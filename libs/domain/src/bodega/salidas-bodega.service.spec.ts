import type { UsuarioAutenticado } from '@erp/domain/auth';
import { SalidasBodegaService } from './salidas-bodega.service.js';
import type { UbicadoConPosicion } from './ubicaciones.repositorio.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const despacha = (p: string) => p === 'integrosewm.integrosewm.salidas';

const pos = (id: number, o: Partial<UbicadoConPosicion> = {}): UbicadoConPosicion => ({
  id,
  idRack: 11,
  nivel: 1,
  estiba: id,
  idProducto: 101,
  idLote: null,
  cantidad: 5,
  lado: 'izquierdo',
  idPasillo: 1,
  codigoPasillo: 'A',
  idAlmacen: 2,
  ...o,
});

function crear(
  o: {
    remision?: { estado: number; fkStatut: number } | null;
    lineas?: Array<{ id: number; idProducto: number; cantidad: number; lotes: string }>;
    ubicaciones?: UbicadoConPosicion[];
    alcanza?: boolean;
  } = {},
) {
  const remision =
    o.remision === null
      ? null
      : { id: 3, ref: 'RM-3', idTercero: 40, estado: 0, fkStatut: 1, ...o.remision };
  const ubic = o.ubicaciones ?? [pos(5), pos(6)];
  const repo = {
    remisionesPorDespachar: vi
      .fn()
      .mockResolvedValue([
        { id: 3, ref: 'RM-3', idTercero: 40, fecha: '2026-12-10', lineas: 1, unidades: 7 },
      ]),
    remision: vi.fn().mockResolvedValue(remision),
    lineasRemision: vi
      .fn()
      .mockResolvedValue(o.lineas ?? [{ id: 15, idProducto: 101, cantidad: 7, lotes: '' }]),
    ubicadoDeProductos: vi.fn().mockResolvedValue(ubic),
    ubicacionesParaMover: vi.fn().mockResolvedValue(ubic),
    restarUbicacion: vi.fn().mockResolvedValue(o.alcanza ?? true),
    registrarMovimiento: vi.fn(),
    marcarDespachada: vi.fn().mockResolvedValue(true),
  };
  const productos = {
    basicosPorIds: vi.fn().mockResolvedValue(new Map([[101, { ref: 'P1', etiqueta: 'Arroz' }]])),
  };
  const stock = { lotesPorIds: vi.fn().mockResolvedValue(new Map([[9, 'L-9']])) };
  const almacenes = { refsPorIds: vi.fn().mockResolvedValue(new Map([[2, 'ALM1']])) };
  const terceros = { nombresPorIds: vi.fn().mockResolvedValue(new Map([[40, 'Cliente SAS']])) };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 10, 15, 30, 0) };
  return {
    s: new SalidasBodegaService(
      repo as never,
      productos as never,
      stock as never,
      almacenes as never,
      terceros as never,
      transacciones as never,
      reloj,
    ),
    repo,
  };
}

const tomas = (...t: Array<[string, number, number]>) => ({
  tomas: t.map(([clave, idUbicacion, cantidad]) => ({ clave, idUbicacion, cantidad })),
});

describe('salidas de la bodega', () => {
  it('exige el permiso «Salidas» y lista las remisiones con su cliente', async () => {
    const { s } = crear();
    await expect(s.remisiones(USUARIO, () => false)).rejects.toMatchObject(e('salidas'));
    const r = await s.remisiones(USUARIO, despacha);
    expect(r[0]).toMatchObject({ ref: 'RM-3', cliente: 'Cliente SAS', unidades: 7 });
  });

  it('el detalle separa la línea por lotes y muestra dónde está cada uno', async () => {
    const { s } = crear({
      lineas: [
        {
          id: 15,
          idProducto: 101,
          cantidad: 7,
          lotes: '[{"loteId":9,"cantidad":4},{"loteId":10,"cantidad":3}]',
        },
      ],
      ubicaciones: [pos(5, { idLote: 9 })],
    });
    const d = await s.detalle(USUARIO, despacha, 3);
    expect(d.remision.cliente).toBe('Cliente SAS');
    expect(d.renglones.map((r) => [r.clave, r.cantidad, r.lote])).toEqual([
      ['15-9', 4, 'L-9'],
      ['15-10', 3, ''],
    ]);
    expect(d.ubicaciones[0]).toMatchObject({ almacen: 'ALM1', pasillo: 'A', lote: 'L-9' });
  });

  it('despacha: resta cada posición, deja el movimiento de salida y marca la remisión', async () => {
    const { s, repo } = crear();
    const r = await s.despachar(USUARIO, despacha, 3, tomas(['15-0', 5, 5], ['15-0', 6, 2]));
    expect(r.unidades).toBe(7);
    expect(repo.restarUbicacion).toHaveBeenCalledWith({}, 5, 5);
    expect(repo.restarUbicacion).toHaveBeenCalledWith({}, 6, 2);
    expect(repo.registrarMovimiento).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        idUbicacion: 5,
        tipo: 2,
        idRackOrigen: 11,
        idRackDestino: null,
        ahora: '2026-12-10 15:30:00',
      }),
    );
    expect(repo.marcarDespachada).toHaveBeenCalledWith({}, 3);
  });

  it('corrige integros: no deja despachar a medias ni dos veces ni sin validar', async () => {
    await expect(
      crear().s.despachar(USUARIO, despacha, 3, tomas(['15-0', 5, 5])),
    ).rejects.toMatchObject(e('pide 7 y se tomaron 5'));
    await expect(
      crear({ remision: { estado: 1, fkStatut: 1 } }).s.despachar(
        USUARIO,
        despacha,
        3,
        tomas(['15-0', 5, 5], ['15-0', 6, 2]),
      ),
    ).rejects.toMatchObject(e('ya fue despachada'));
    await expect(
      crear({ remision: { estado: 0, fkStatut: 0 } }).s.despachar(
        USUARIO,
        despacha,
        3,
        tomas(['15-0', 5, 5], ['15-0', 6, 2]),
      ),
    ).rejects.toMatchObject(e('no está validada'));
  });

  it('rechaza sacar más de lo que hay, otro producto u otro lote, y si cambió mientras tanto', async () => {
    const mas = crear({ ubicaciones: [pos(5, { cantidad: 6 })] });
    await expect(
      mas.s.despachar(USUARIO, despacha, 3, tomas(['15-0', 5, 7])),
    ).rejects.toMatchObject(e('hay 6 y se quieren sacar 7'));
    const otro = crear({ ubicaciones: [pos(5, { idProducto: 202, cantidad: 9 })] });
    await expect(
      otro.s.despachar(USUARIO, despacha, 3, tomas(['15-0', 5, 7])),
    ).rejects.toMatchObject(e('no tiene el producto'));
    const lote = crear({
      lineas: [{ id: 15, idProducto: 101, cantidad: 7, lotes: '[{"loteId":9,"cantidad":7}]' }],
      ubicaciones: [pos(5, { idLote: 10, cantidad: 9 })],
    });
    await expect(
      lote.s.despachar(USUARIO, despacha, 3, tomas(['15-9', 5, 7])),
    ).rejects.toMatchObject(e('no tiene el producto'));
    const cambio = crear({ alcanza: false, ubicaciones: [pos(5, { cantidad: 9 })] });
    await expect(
      cambio.s.despachar(USUARIO, despacha, 3, tomas(['15-0', 5, 7])),
    ).rejects.toMatchObject(e('cambió mientras tanto'));
    expect(cambio.repo.marcarDespachada).not.toHaveBeenCalled();
  });
});
