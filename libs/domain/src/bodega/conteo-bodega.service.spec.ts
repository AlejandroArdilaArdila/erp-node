import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConteoBodegaService } from './conteo-bodega.service.js';
import type { UbicadoConPosicion } from './ubicaciones.repositorio.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const cuenta = (p: string) => p === 'integrosewm.integrosewm.inventario';

const pos = (id: number, cantidad: number): UbicadoConPosicion => ({
  id,
  idRack: 11,
  nivel: 1,
  estiba: id,
  idProducto: 101,
  idLote: null,
  cantidad,
  lado: 'izquierdo',
  idPasillo: 1,
  codigoPasillo: 'A',
  idAlmacen: 2,
});

function crear(filas = [pos(5, 12), pos(6, 3)], fija = true) {
  const repo = {
    ubicadoEnAlmacen: vi.fn().mockResolvedValue(filas),
    ubicacionesParaMover: vi.fn().mockResolvedValue(filas),
    fijarCantidad: vi.fn().mockResolvedValue(fija),
    registrarMovimiento: vi.fn(),
  };
  const s = new ConteoBodegaService(
    repo as never,
    {
      basicosPorIds: vi.fn().mockResolvedValue(new Map([[101, { ref: 'P1', etiqueta: 'Arroz' }]])),
    } as never,
    { lotesPorIds: vi.fn().mockResolvedValue(new Map()) } as never,
    { ejecutar: (fn: (t: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 10, 15, 30, 0) },
  );
  return { s, repo };
}

const ajustes = (...a: Array<[number, number, number]>) => ({
  ajustes: a.map(([idUbicacion, sistema, contado]) => ({ idUbicacion, sistema, contado })),
});

describe('inventario de la bodega (conteo por posición)', () => {
  it('exige el permiso «Inventario» y lista lo ubicado del almacén', async () => {
    const { s } = crear();
    await expect(s.posiciones(USUARIO, () => false, 2)).rejects.toMatchObject(e('inventario'));
    const r = await s.posiciones(USUARIO, cuenta, 2);
    expect(r[0]).toMatchObject({ ref: 'P1', pasillo: 'A', cantidad: 12 });
  });

  it('ajusta a lo contado y deja el movimiento: faltante sale de la posición, sobrante entra', async () => {
    const { s, repo } = crear();
    const r = await s.ajustar(USUARIO, cuenta, ajustes([6, 3, 5], [5, 12, 10]));
    expect(r).toMatchObject({ posiciones: 2, sobrantes: 2, faltantes: 2 });
    expect(repo.ubicacionesParaMover).toHaveBeenCalledWith({}, [5, 6]);
    expect(repo.fijarCantidad).toHaveBeenCalledWith({}, 5, 12, 10);
    expect(repo.registrarMovimiento).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        idUbicacion: 5,
        tipo: 3,
        cantidad: 2,
        idRackOrigen: 11,
        idRackDestino: null,
        ahora: '2026-12-10 15:30:00',
      }),
    );
    expect(repo.registrarMovimiento).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        idUbicacion: 6,
        cantidad: 2,
        idRackOrigen: null,
        idRackDestino: 11,
      }),
    );
  });

  it('ignora lo que coincide y rechaza si no hay diferencias, negativos o repetidos', async () => {
    const { s, repo } = crear();
    await expect(s.ajustar(USUARIO, cuenta, ajustes([5, 12, 12]))).rejects.toMatchObject(
      e('No hay diferencias'),
    );
    await expect(s.ajustar(USUARIO, cuenta, ajustes([5, 12, -1]))).rejects.toMatchObject(
      e('negativo'),
    );
    await expect(
      s.ajustar(USUARIO, cuenta, ajustes([5, 12, 10], [5, 12, 9])),
    ).rejects.toMatchObject(e('dos veces'));
    expect(repo.registrarMovimiento).not.toHaveBeenCalled();
  });

  it('rechaza si la cantidad cambió mientras se contaba', async () => {
    await expect(
      crear([pos(5, 11)]).s.ajustar(USUARIO, cuenta, ajustes([5, 12, 10])),
    ).rejects.toMatchObject(e('cambió mientras contaba'));
    await expect(
      crear([pos(5, 12)], false).s.ajustar(USUARIO, cuenta, ajustes([5, 12, 10])),
    ).rejects.toMatchObject(e('cambió mientras contaba'));
  });
});
