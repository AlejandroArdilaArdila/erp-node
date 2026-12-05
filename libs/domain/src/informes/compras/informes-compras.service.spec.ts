import { BadRequestException } from '@nestjs/common';
import { InformesComprasService } from './informes-compras.service.js';

function crear(constantes: Record<string, string> = {}) {
  const resumen = {
    consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
    proveedores: vi.fn(async () => []),
  };
  const proveedor = { consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })) };
  const mensuales = { consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })) };
  const comparativo = { consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })) };
  const configCompras = { columnaAlmacenCompra: vi.fn(async () => true) };
  const config = {
    valores: vi.fn(async () => new Map(Object.entries(constantes))),
    columnas: vi.fn(async () => new Set(['icui'])),
  };
  const servicio = new InformesComprasService(
    resumen as never,
    proveedor as never,
    mensuales as never,
    comparativo as never,
    configCompras as never,
    config as never,
  );
  return { servicio, resumen, proveedor, mensuales, comparativo };
}

const error = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return ((e as BadRequestException).getResponse() as { error: string }).error;
  }
  throw new Error('no falló');
};

describe('InformesComprasService', () => {
  it('resumen: valida el periodo y pasa la consulta de la grilla', async () => {
    const { servicio, resumen } = crear();
    expect(await error(servicio.consultarResumen(1, { parametros: {} }))).toContain(
      'Parámetros inválidos (fechaDesde',
    );
    expect(
      await error(
        servicio.consultarResumen(1, {
          parametros: { fechaDesde: '2026-12-01', fechaHasta: '2026-11-01' },
        }),
      ),
    ).toContain('fechaDesde debe ser anterior');
    await servicio.consultarResumen(2, {
      cantidad: 10,
      parametros: { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' },
    });
    expect(resumen.consultar).toHaveBeenCalledWith(
      { desde: 0, cantidad: 10, orden: null, filtros: [] },
      2,
      { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' },
    );
  });

  it('compras por proveedor: opciones y margen desde las constantes (valores viejos → pct)', async () => {
    const { servicio, proveedor } = crear({
      INFORMES_COMPRAS_MARGEN_PRECIO: 'ultima_venta',
      INFORMES_COMPRAS_MARGEN_TIPO: 'pct_costo',
      PRECIOS_TIPO_MARGEN: 'rentabilidad',
      MAIN_INFO_COSTCENTER: '1',
      INTEGROS_ALMACENES_PADRES_SUCURSALES: '1',
      INFORMES_OCULTAR_DESCODIFICADOS: '1',
    });
    await servicio.consultarComprasProveedor(1, {
      parametros: { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' },
    });
    expect(proveedor.consultar).toHaveBeenCalledWith(
      expect.anything(),
      1,
      expect.objectContaining({ categorias: [], categoriasProveedor: [] }),
      {
        ocultarDescodificados: true,
        centroCostoActivo: true,
        almacenPorPadre: true,
        columnaAlmacenCompra: true,
        columnasLineaCompra: new Set(['icui']),
      },
      { precio: 'ultima_venta', tipo: 'pct', tipoMargen: 'rentabilidad' },
    );
  });

  it('configuración del margen: por defecto ficha y % con la fórmula de la empresa', async () => {
    const c = await crear().servicio.configMargen();
    expect(c).toMatchObject({ precio: 'ficha', tipo: 'pct', tipoMargen: 'utilidad' });
    expect(c.opcionesPrecio.map((o) => o.clave)).toEqual(['ficha', 'ultima_venta']);
    expect(c.opcionesTipo[1].etiqueta).toBe('Porcentaje: Utilidad (sobre costo)');
  });

  it('compras mensuales: el tipo de proveedor solo acepta los valores conocidos', async () => {
    const { servicio, mensuales } = crear();
    // Corrige Dolibarr: `se.{$tipo_proveedor} = 1` dejaba inyectar SQL.
    expect(
      await error(
        servicio.consultarComprasMensuales(1, {
          parametros: { anio: 2026, tipoProveedor: 'asociado = 1 OR 1' },
        }),
      ),
    ).toContain('tipoProveedor');
    await servicio.consultarComprasMensuales(1, {
      orden: { campo: 'porcentajePonderado', descendente: true },
      parametros: { anio: 2026, tipoProveedor: 'accionista' },
    });
    expect(mensuales.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ orden: { campo: 'porcentajePonderado', descendente: true } }),
      1,
      { anio: 2026, tipoProveedor: 'accionista', categorias: [], centrosCosto: [] },
      expect.anything(),
    );
  });

  it('comparativo: columnas según los años pedidos y años/meses ordenados en la respuesta', async () => {
    const { servicio, comparativo } = crear();
    const r = await servicio.consultarComparativo(1, {
      orden: { campo: 'anio2025mes3', descendente: true },
      parametros: { anios: [2025, 2026], meses: [3, 1] },
    });
    expect(r).toMatchObject({ anios: [2026, 2025], meses: [1, 3] });
    expect(comparativo.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ orden: { campo: 'anio2025mes3', descendente: true } }),
      1,
      expect.objectContaining({ modo: 'producto', metrica: 'cantidad' }),
      expect.anything(),
    );
    // Columna de un año no pedido o variación con un solo año: 400.
    expect(
      await error(
        servicio.consultarComparativo(1, {
          orden: { campo: 'anio2024', descendente: true },
          parametros: { anios: [2026], meses: [1] },
        }),
      ),
    ).toContain('Consulta inválida');
    expect(
      await error(
        servicio.consultarComparativo(1, {
          orden: { campo: 'variacion', descendente: true },
          parametros: { anios: [2026], meses: [1] },
        }),
      ),
    ).toContain('Consulta inválida');
    expect(
      await error(servicio.consultarComparativo(1, { parametros: { anios: [], meses: [1] } })),
    ).toContain('anios');
  });

  it('selector de proveedores: texto acotado', async () => {
    const { servicio, resumen } = crear();
    await servicio.proveedores(3, 'x'.repeat(300));
    expect(resumen.proveedores).toHaveBeenCalledWith(3, 'x'.repeat(100));
    await servicio.proveedores(3, undefined);
    expect(resumen.proveedores).toHaveBeenLastCalledWith(3, '');
  });
});
