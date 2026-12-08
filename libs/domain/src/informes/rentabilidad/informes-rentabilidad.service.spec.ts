import { InformesRentabilidadService } from './informes-rentabilidad.service.js';

const columnas = { producto: new Set(), lineaCompra: new Set(), precioProveedor: new Set() };

function crear(constantes: Record<string, string> = {}) {
  const utilidad = {
    consultar: vi.fn(async (..._args: unknown[]) => ({ filas: [], total: 0, totales: {} })),
  };
  const margen = { consultar: vi.fn(async () => ({ filas: [], total: 0 })) };
  const ingresos = { consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })) };
  const selectores = {
    terceros: vi.fn(async () => []),
    productos: vi.fn(async () => []),
    categorias: vi.fn(async () => []),
  };
  const config = {
    valores: vi.fn(
      async (nombres: string[]) =>
        new Map(nombres.filter((n) => n in constantes).map((n) => [n, constantes[n]])),
    ),
    columnasCosto: vi.fn(async () => columnas),
  };
  return {
    servicio: new InformesRentabilidadService(
      utilidad as never,
      margen as never,
      ingresos as never,
      selectores as never,
      config as never,
    ),
    utilidad,
    margen,
    ingresos,
    selectores,
  };
}

const periodo = { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' };

describe('InformesRentabilidadService', () => {
  describe('Utilidad real', () => {
    it('valores por defecto: agrupado por factura, costo registrado en la venta y margen en %', async () => {
      const { servicio, utilidad } = crear();
      const r = await servicio.consultarUtilidad(3, { cantidad: 10, parametros: periodo });
      expect(utilidad.consultar).toHaveBeenCalledWith(
        { desde: 0, cantidad: 10, orden: null, filtros: [] },
        3,
        { ...periodo, agrupacion: 'factura', soloConCostos: false },
        { fuente: 'venta', forma: 'pct', tipoMargen: 'utilidad', columnas },
      );
      expect(r.forma).toBe('pct');
    });

    it('lee INFORMES_UTILIDAD_COSTO/_TIPO y PRECIOS_TIPO_MARGEN; una fuente desconocida pasa a la de defecto', async () => {
      const { servicio, utilidad } = crear({
        INFORMES_UTILIDAD_COSTO: 'pmp',
        INFORMES_UTILIDAD_TIPO: 'valor',
        PRECIOS_TIPO_MARGEN: 'rentabilidad',
      });
      await servicio.consultarUtilidad(1, { parametros: periodo });
      expect(utilidad.consultar.mock.calls[0]?.[3]).toMatchObject({
        fuente: 'pmp',
        forma: 'valor',
        tipoMargen: 'rentabilidad',
      });
      const otro = crear({ INFORMES_UTILIDAD_COSTO: 'x', INFORMES_UTILIDAD_TIPO: 'margen_viejo' });
      await otro.servicio.consultarUtilidad(1, { parametros: periodo });
      // Valores viejos del tipo pasan a 'pct' (informesTipoMargenNormalizado).
      expect(otro.utilidad.consultar.mock.calls[0]?.[3]).toMatchObject({
        fuente: 'venta',
        forma: 'pct',
      });
    });

    it('400 con agrupación desconocida, fechas al revés o campos que no existen', async () => {
      const { servicio } = crear();
      await expect(
        servicio.consultarUtilidad(1, { parametros: { ...periodo, agrupacion: 'vendedor' } }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        servicio.consultarUtilidad(1, {
          parametros: { fechaDesde: '2026-12-01', fechaHasta: '2026-11-01' },
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        servicio.consultarUtilidad(1, {
          parametros: periodo,
          filtros: [{ campo: 't.utilidad', operador: 'igual', valores: [1] }],
        }),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('Margen por producto', () => {
    it('por defecto: costo de la venta y margen en pesos; tipos y categorías vacíos', async () => {
      const { servicio, margen } = crear({ PRECIOS_TIPO_MARGEN: 'rentabilidad' });
      const r = await servicio.consultarMargen(2, { parametros: periodo });
      expect(margen.consultar).toHaveBeenCalledWith(
        { desde: 0, cantidad: 50, orden: null, filtros: [] },
        2,
        { ...periodo, categorias: [], tipos: [] },
        { fuente: 'venta', forma: 'valor', tipoMargen: 'rentabilidad', columnas },
      );
      expect(r.forma).toBe('valor');
    });

    it('400 con un tipo de producto que no es 0 ni 1', async () => {
      const { servicio } = crear();
      await expect(
        servicio.consultarMargen(1, { parametros: { ...periodo, tipos: [2] } }),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('Ingresos por cliente', () => {
    it('sin periodo (toda la historia) y agrupado por cliente y comercial', async () => {
      const { servicio, ingresos } = crear();
      await servicio.consultarIngresos(4, {});
      expect(ingresos.consultar).toHaveBeenCalledWith(
        { desde: 0, cantidad: 50, orden: null, filtros: [] },
        4,
        { agrupacion: 'clienteComercial' },
      );
    });

    it('el periodo lleva las dos fechas o ninguna', async () => {
      const { servicio } = crear();
      await expect(
        servicio.consultarIngresos(1, { parametros: { fechaDesde: '2026-11-01' } }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        servicio.consultarIngresos(1, { parametros: { ...periodo, agrupacion: 'comercial' } }),
      ).resolves.toBeDefined();
    });
  });

  it('configuración del margen de cada informe con sus opciones', async () => {
    const { servicio } = crear({ INFORMES_MARGEN_COSTO: 'costo' });
    const r = await servicio.configMargen('margen');
    expect(r).toMatchObject({ fuente: 'costo', forma: 'valor', tipoMargen: 'utilidad' });
    expect(r.opcionesFuente.map((o) => o.clave)).toEqual([
      'pmp',
      'ultima_factura',
      'ultimo_proveedor',
      'mejor_proveedor',
      'costo',
      'venta',
    ]);
    expect(r.opcionesForma.map((o) => o.clave)).toEqual(['valor', 'pct']);
    expect((await servicio.configMargen('utilidad')).forma).toBe('pct');
  });

  it('selectores: búsqueda recortada; 400 si no es texto o es muy larga', async () => {
    const { servicio, selectores } = crear();
    await servicio.terceros(1, '  ana ');
    expect(selectores.terceros).toHaveBeenCalledWith(1, 'ana');
    await servicio.productos(1, undefined);
    expect(selectores.productos).toHaveBeenCalledWith(1, '');
    await expect(servicio.categorias(1, ['a'])).rejects.toMatchObject({ status: 400 });
    await expect(servicio.categorias(1, 'x'.repeat(201))).rejects.toMatchObject({ status: 400 });
  });
});
