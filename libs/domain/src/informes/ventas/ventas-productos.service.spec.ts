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

describe('VentasProductosService.explicar', () => {
  function conExplicar(constantes: Record<string, string> = {}) {
    const c = crear(constantes);
    const explicar = vi.fn(async () => ({
      grupo: null,
      promedio: null,
      peores: [],
      participacion: null,
    }));
    Object.assign(c.repositorio, { explicar });
    const config = (c.servicio as unknown as { config: Record<string, unknown> }).config;
    config.valores = vi.fn(async () => new Map<string, string>());
    return { ...c, explicar };
  }

  it('costo del período por defecto, con su descripción; sin cliente', async () => {
    const { servicio, explicar } = conExplicar();
    const e = await servicio.explicar(1, { idProducto: 9, parametros });
    expect(explicar).toHaveBeenCalledWith(
      1,
      9,
      expect.objectContaining({ fechaHasta: '2026-11-30', usuarios: [] }),
      expect.objectContaining({ fuente: 'periodo', columnaAlmacenVenta: true }),
    );
    expect(e.fuente).toMatchObject({
      clave: 'periodo',
      etiqueta: 'Promedio de compras del período',
    });
    expect(e.fuente.descripcion).toContain('Cambia según las fechas elegidas');
    expect(e.cliente).toBeNull();
  });

  it('otra fuente usa su descripción; sin producto → 400', async () => {
    const { servicio } = conExplicar({ fuente: 'pmp' });
    expect((await servicio.explicar(1, { idProducto: 9, parametros })).fuente.clave).toBe('pmp');
    await expect(servicio.explicar(1, { idProducto: 0, parametros })).rejects.toMatchObject({
      status: 400,
    });
  });
});
