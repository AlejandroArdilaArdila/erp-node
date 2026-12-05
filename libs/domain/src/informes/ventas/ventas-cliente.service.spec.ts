import { VentasClienteService } from './ventas-cliente.service.js';

function crear() {
  const repositorio = {
    consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
    facturasDeFila: vi.fn(async () => []),
  };
  const config = {
    centroCostoActivo: vi.fn(async () => true),
    columnas: vi.fn(async () => new Set<string>()),
  };
  return { servicio: new VentasClienteService(repositorio as never, config as never), repositorio };
}
const parametros = { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' };

describe('VentasClienteService', () => {
  it('consulta: parámetros con valores por defecto y opciones de centro de costo', async () => {
    const { servicio, repositorio } = crear();
    await servicio.consultar(2, {
      parametros: { ...parametros, tercero: 9, caja: { usuario: 4, ...parametros } },
    });
    expect(repositorio.consultar).toHaveBeenCalledWith(
      { desde: 0, cantidad: 50, orden: null, filtros: [] },
      2,
      {
        ...parametros,
        tercero: 9,
        categorias: [],
        centrosCosto: [],
        caja: { usuario: 4, ...parametros },
      },
      { centroCostoActivo: true, columnaAlmacenVenta: false },
    );
  });

  it('caja incompleta o campos desconocidos → 400', async () => {
    const { servicio } = crear();
    await expect(
      servicio.consultar(1, { parametros: { ...parametros, caja: { usuario: 4 } } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, { parametros: { ...parametros, usuarios: [1] } }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('facturas de una fila: exige cliente y producto, y pasa los filtros de la grilla', async () => {
    const { servicio, repositorio } = crear();
    await expect(servicio.facturasDeFila(1, { idTercero: 2, parametros })).rejects.toMatchObject({
      status: 400,
    });
    const filtros = [{ campo: 'refFactura', operador: 'igual', valores: ['MBOY1'] }];
    await servicio.facturasDeFila(1, { idTercero: 2, idProducto: 7, filtros, parametros });
    expect(repositorio.facturasDeFila).toHaveBeenCalledWith(
      1,
      2,
      7,
      expect.objectContaining(parametros),
      expect.anything(),
      filtros,
    );
  });
});
