import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AlmacenadosBodegaService } from './almacenados-bodega.service.js';
import type { RackDePosicion, UbicadoConPosicion } from './ubicaciones.repositorio.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const mueve = (p: string) => p === 'integrosewm.integrosewm.almacenados';

const ORIGEN: UbicadoConPosicion = {
  id: 5,
  idRack: 11,
  nivel: 1,
  estiba: 1,
  idProducto: 101,
  idLote: 9,
  cantidad: 20,
  lado: 'izquierdo',
  idPasillo: 1,
  codigoPasillo: 'A',
  idAlmacen: 2,
};
const rack = (id: number, idAlmacen: number): RackDePosicion => ({
  id,
  idPasillo: 1,
  codigoPasillo: 'A',
  idAlmacen,
  niveles: 4,
  estibas: 10,
});

function crear(o: { destino?: number | null; alcanza?: boolean } = {}) {
  const repo = {
    ubicadoEnAlmacen: vi.fn().mockResolvedValue([ORIGEN]),
    ubicacionesParaMover: vi.fn().mockResolvedValue([ORIGEN]),
    racksDePosicion: vi.fn().mockResolvedValue([rack(11, 2), rack(12, 2), rack(30, 3)]),
    restarUbicacion: vi.fn().mockResolvedValue(o.alcanza ?? true),
    ubicacionExistente: vi.fn().mockResolvedValue(o.destino ?? null),
    sumarUbicacion: vi.fn(),
    crearUbicacion: vi.fn().mockResolvedValue(88),
    registrarMovimiento: vi.fn(),
  };
  const productos = {
    basicosPorIds: vi.fn().mockResolvedValue(new Map([[101, { ref: 'P1', etiqueta: 'Arroz' }]])),
  };
  const stock = { lotesPorIds: vi.fn().mockResolvedValue(new Map([[9, 'L-9']])) };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 10, 15, 30, 0) };
  return {
    s: new AlmacenadosBodegaService(
      repo as never,
      productos as never,
      stock as never,
      transacciones as never,
      reloj,
    ),
    repo,
  };
}

const mov = (o: Partial<{ idRack: number; nivel: number; estiba: number; cantidad: number }>) => ({
  movimientos: [{ idUbicacion: 5, idRack: 12, nivel: 2, estiba: 3, cantidad: 8, ...o }],
});

describe('productos almacenados', () => {
  it('lista lo ubicado; ver con «Ver gestión de bodegas», mover con «Almacenados»', async () => {
    const { s } = crear();
    await expect(s.almacenados(USUARIO, () => false, 2)).rejects.toMatchObject(e('ver'));
    const v = await s.almacenados(USUARIO, (p) => p === 'integrosewm.integrosewm.ver_bodegas', 2);
    expect(v.puedeMover).toBe(false);
    expect(v.productos[0]).toMatchObject({ ref: 'P1', lote: 'L-9', pasillo: 'A', cantidad: 20 });
    await expect(
      s.mover(USUARIO, (p) => p === 'integrosewm.integrosewm.ver_bodegas', mov({})),
    ).rejects.toMatchObject(e('mover'));
  });

  it('resta del origen, crea el destino con el mismo lote y deja el movimiento de almacén', async () => {
    const { s, repo } = crear();
    const r = await s.mover(USUARIO, mueve, mov({}));
    expect(r.unidades).toBe(8);
    expect(repo.restarUbicacion).toHaveBeenCalledWith({}, 5, 8);
    expect(repo.crearUbicacion).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ idProducto: 101, idLote: 9, idRack: 12, nivel: 2, estiba: 3 }),
    );
    expect(repo.registrarMovimiento).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        idUbicacion: 88,
        tipo: 1,
        idRackOrigen: 11,
        idRackDestino: 12,
        ahora: '2026-12-10 15:30:00',
      }),
    );
  });

  it('suma a la fila del destino si ya está el producto', async () => {
    const { s, repo } = crear({ destino: 40 });
    await s.mover(USUARIO, mueve, mov({}));
    expect(repo.sumarUbicacion).toHaveBeenCalledWith({}, 40, 8);
    expect(repo.crearUbicacion).not.toHaveBeenCalled();
  });

  it('rechaza mover más de lo que hay, a otro almacén, a la misma posición o fuera del rack', async () => {
    const { s, repo } = crear();
    await expect(
      s.mover(USUARIO, mueve, {
        movimientos: [
          { idUbicacion: 5, idRack: 12, nivel: 1, estiba: 1, cantidad: 15 },
          { idUbicacion: 5, idRack: 12, nivel: 1, estiba: 2, cantidad: 6 },
        ],
      }),
    ).rejects.toMatchObject(e('hay 20 y se quieren mover 21'));
    await expect(s.mover(USUARIO, mueve, mov({ idRack: 30 }))).rejects.toMatchObject(
      e('traslado de inventario'),
    );
    await expect(
      s.mover(USUARIO, mueve, mov({ idRack: 11, nivel: 1, estiba: 1 })),
    ).rejects.toMatchObject(e('misma posición'));
    await expect(s.mover(USUARIO, mueve, mov({ nivel: 5 }))).rejects.toMatchObject(
      e('4 niveles y 10 estibas'),
    );
    expect(repo.restarUbicacion).not.toHaveBeenCalled();
  });

  it('si el origen cambió entre tanto, no deja la cantidad negativa', async () => {
    const { s, repo } = crear({ alcanza: false });
    await expect(s.mover(USUARIO, mueve, mov({}))).rejects.toMatchObject(e('cambió'));
    expect(repo.crearUbicacion).not.toHaveBeenCalled();
  });
});
