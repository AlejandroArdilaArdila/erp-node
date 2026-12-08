import { VentasProductosService } from './ventas-productos.service.js';

const columnas = { producto: new Set(), lineaCompra: new Set(), precioProveedor: new Set() };

function crear(constantes: Record<string, string> = {}) {
  const repositorio = { consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })) };
  const config = {
    opcionesCosto: vi.fn(
      async (_f: string, _i: string, fuentes: readonly string[], def: string) => ({
        fuente: fuentes.includes(constantes.fuente ?? '') ? constantes.fuente : def,
        conIva: constantes.iva === 'con',
        tipoMargen: 'utilidad',
        centroCostoActivo: false,
      }),
    ),
    columnasCosto: vi.fn(async () => columnas),
    columnas: vi.fn(async () => new Set(['fk_almacen_venta'])),
  };
  return {
    servicio: new VentasProductosService(repositorio as never, config as never),
    repositorio,
  };
}

const parametros = { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' };

describe('VentasProductosService', () => {
  it('separa grilla y parámetros, con valores por defecto, y pasa la configuración del costo', async () => {
    const { servicio, repositorio } = crear({ fuente: 'pmp', iva: 'con' });
    await servicio.consultar(3, { cantidad: 10, parametros });
    expect(repositorio.consultar).toHaveBeenCalledWith(
      { desde: 0, cantidad: 10, orden: null, filtros: [] },
      3,
      { ...parametros, usuarios: [], categorias: [], centrosCosto: [] },
      expect.objectContaining({ fuente: 'pmp', conIva: true, columnaAlmacenVenta: true }),
    );
  });

  it('sin fechas, con fechas al revés o con campos desconocidos → 400', async () => {
    const { servicio } = crear();
    await expect(servicio.consultar(1, {})).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, { parametros: { fechaDesde: '2026-12-01', fechaHasta: '2026-11-01' } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, { parametros: { ...parametros, sql: 'x' } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, {
        parametros,
        filtros: [{ campo: 'p.label', operador: 'igual', valores: ['x'] }],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('config del costo: fuente por defecto "periodo" y las 7 opciones', async () => {
    const r = await crear().servicio.configCosto();
    expect(r.fuente).toBe('periodo');
    expect(r.iva).toBe('sin');
    expect(r.opciones.map((o) => o.clave)).toEqual([
      'periodo',
      'pmp',
      'ultima_factura',
      'ultimo_proveedor',
      'mejor_proveedor',
      'costo',
      'venta',
    ]);
  });
});
