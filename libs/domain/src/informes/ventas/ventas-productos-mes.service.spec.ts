import { VentasProductosMesService } from './ventas-productos-mes.service.js';

function crear() {
  const repositorio = {
    consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
    detalleDiario: vi.fn(async () => []),
  };
  const config = {
    opcionesCosto: vi.fn(async () => ({
      fuente: 'pmp',
      conIva: false,
      tipoMargen: 'rentabilidad',
      centroCostoActivo: false,
    })),
    columnasCosto: vi.fn(async () => ({
      producto: new Set(),
      lineaCompra: new Set(),
      precioProveedor: new Set(),
    })),
    columnas: vi.fn(async () => new Set<string>()),
  };
  return {
    servicio: new VentasProductosMesService(repositorio as never, config as never),
    repositorio,
    config,
  };
}
const parametros = { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' };

describe('VentasProductosMesService', () => {
  it('modo de rentabilidad por defecto en %, y la fuente por defecto del informe es PMP', async () => {
    const { servicio, repositorio, config } = crear();
    await servicio.consultar(1, { parametros });
    expect(config.opcionesCosto).toHaveBeenCalledWith(
      'INFORMES_VPPM_COSTO',
      'INFORMES_VPPM_COSTO_IVA',
      expect.any(Array),
      'pmp',
    );
    expect(repositorio.consultar).toHaveBeenCalledWith(
      expect.anything(),
      1,
      expect.objectContaining({ modoRentabilidad: 'pct' }),
      expect.objectContaining({ fuente: 'pmp', tipoMargen: 'rentabilidad' }),
    );
  });

  it('modo desconocido o filtro sobre una columna que no existe → 400', async () => {
    const { servicio } = crear();
    await expect(
      servicio.consultar(1, { parametros: { ...parametros, modoRentabilidad: 'x' } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, {
        parametros,
        orden: { campo: 'costo_total', descendente: true },
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('detalle por día: exige cliente y producto', async () => {
    const { servicio, repositorio } = crear();
    await expect(servicio.detalleDiario(1, { idCliente: 2, parametros })).rejects.toMatchObject({
      status: 400,
    });
    await servicio.detalleDiario(1, { idCliente: 2, idProducto: 9, parametros });
    expect(repositorio.detalleDiario).toHaveBeenCalledWith(
      1,
      2,
      9,
      expect.objectContaining(parametros),
      expect.anything(),
    );
  });
});
