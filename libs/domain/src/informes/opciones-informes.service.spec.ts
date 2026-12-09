import { OpcionesInformesService } from './opciones-informes.service.js';
import type { OpcionesInformesRepositorio } from './opciones-informes.repositorio.js';
import type { ConfigInformesService } from './costos/config-informes.service.js';

function crear(centroCostoActivo: boolean) {
  const repositorio = {
    usuarios: vi.fn(async () => [{ id: 1, texto: 'ana' }]),
    categorias: vi.fn(async (_e: number, tipo: 0 | 1) => [{ id: 10 + tipo, texto: `c${tipo}` }]),
    centrosCosto: vi.fn(async () => [{ id: 3, texto: 'Norte' }]),
  };
  const config = { centroCostoActivo: vi.fn(async () => centroCostoActivo) };
  const servicio = new OpcionesInformesService(
    repositorio as unknown as OpcionesInformesRepositorio,
    config as unknown as ConfigInformesService,
  );
  return { servicio, repositorio };
}

describe('OpcionesInformesService', () => {
  it('junta usuarios, categorías de producto y de proveedor y centros de costo', async () => {
    const { servicio, repositorio } = crear(true);
    expect(await servicio.opciones(2)).toEqual({
      usuarios: [{ id: 1, texto: 'ana' }],
      categoriasProducto: [{ id: 10, texto: 'c0' }],
      categoriasProveedor: [{ id: 11, texto: 'c1' }],
      centrosCosto: [{ id: 3, texto: 'Norte' }],
      centroCostoActivo: true,
    });
    expect(repositorio.usuarios).toHaveBeenCalledWith(2);
    expect(repositorio.categorias).toHaveBeenCalledWith(2, 0);
    expect(repositorio.categorias).toHaveBeenCalledWith(2, 1);
  });

  it('sin centros de costo activos no los consulta', async () => {
    const { servicio, repositorio } = crear(false);
    const r = await servicio.opciones(1);
    expect(r.centrosCosto).toEqual([]);
    expect(r.centroCostoActivo).toBe(false);
    expect(repositorio.centrosCosto).not.toHaveBeenCalled();
  });
});
