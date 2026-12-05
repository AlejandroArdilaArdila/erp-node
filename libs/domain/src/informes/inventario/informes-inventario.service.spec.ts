import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { InformesInventarioService } from './informes-inventario.service.js';

function crear(constantes: Record<string, string> = {}) {
  const repo = () => ({ consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })) });
  const agotada = repo();
  const reabastecimiento = repo();
  const ajustes = repo();
  const inventario = { ...repo(), buscarProductos: vi.fn(async () => []) };
  const columnas = { producto: new Set(), lineaCompra: new Set(), precioProveedor: new Set() };
  const config = {
    valores: vi.fn(async () => new Map(Object.entries(constantes))),
    columnasCosto: vi.fn(async () => columnas),
  };
  const servicio = new InformesInventarioService(
    agotada as never,
    reabastecimiento as never,
    ajustes as never,
    inventario as never,
    config as never,
  );
  return { servicio, agotada, reabastecimiento, ajustes, inventario, columnas };
}

describe('InformesInventarioService', () => {
  it('lee STOCK_SUPPORTS_SERVICES e INFORMES_OCULTAR_DESCODIFICADOS como getDolGlobal', async () => {
    const { servicio, agotada, reabastecimiento } = crear({
      STOCK_SUPPORTS_SERVICES: '1',
      INFORMES_OCULTAR_DESCODIFICADOS: '0',
    });
    await servicio.mercanciaAgotada(2, {});
    await servicio.reabastecimientoProductos(2, { cantidad: 10 });
    const opciones = { stockDeServicios: true, ocultarDescodificados: false };
    expect(agotada.consultar).toHaveBeenCalledWith(expect.anything(), 2, opciones);
    expect(reabastecimiento.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ cantidad: 10 }),
      2,
      opciones,
    );
  });

  it('ajustes de salida: periodo obligatorio, usuarios por defecto vacíos', async () => {
    const { servicio, ajustes } = crear();
    await expect(servicio.ajustesSalida({})).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.ajustesSalida({
        parametros: { fechaDesde: '2026-11-30', fechaHasta: '2026-11-01' },
      }),
    ).rejects.toMatchObject({ status: 400 });
    await servicio.ajustesSalida({
      parametros: { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' },
    });
    expect(ajustes.consultar).toHaveBeenCalledWith(expect.anything(), {
      fechaDesde: '2026-11-01',
      fechaHasta: '2026-11-30',
      usuarios: [],
    });
  });

  it('rechaza columnas que no son de la grilla (nunca SQL del cliente)', async () => {
    const { servicio } = crear();
    await expect(
      servicio.mercanciaAgotada(1, { orden: { campo: 'ps.reel', descendente: true } }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('inventario: constantes del informe, fuente "venta" o desconocida → costo de la ficha', async () => {
    const { servicio, inventario, columnas } = crear({
      INFORMES_INVENTARIO_COSTO: 'venta',
      INFORMES_INVENTARIO_COSTO_IVA: 'con',
      INFORMES_INVENTARIO_ALMACENES: 'suyos',
      INTEGROS_ALMACENES_PADRES_SUCURSALES: '1',
      PRECIOS_TIPO_MARGEN: 'rentabilidad',
    });
    await servicio.consultarInventario(3, { cantidad: 20, parametros: { productos: [7, 9] } });
    expect(inventario.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ cantidad: 20, desde: 0 }),
      3,
      { categorias: [], productos: [7, 9] },
      {
        stockDeServicios: false,
        ocultarDescodificados: false,
        fuente: 'costo',
        conIva: true,
        tipoMargen: 'rentabilidad',
        almacenes: 'suyos',
        padresSucursales: true,
        columnas,
      },
    );
    await expect(servicio.configCostoInventario()).resolves.toMatchObject({
      fuente: 'costo',
      iva: 'con',
      almacenes: 'suyos',
    });
    const { opciones } = await servicio.configCostoInventario();
    expect(opciones.map((o) => o.clave)).not.toContain('venta');
  });

  it('inventario: valores de fábrica y parámetros inválidos', async () => {
    const { servicio } = crear({ INFORMES_INVENTARIO_COSTO: 'ultima_factura' });
    await expect(servicio.configCostoInventario()).resolves.toMatchObject({
      fuente: 'ultima_factura',
      iva: 'sin',
      almacenes: 'todos',
      tipoMargen: 'utilidad',
    });
    await expect(
      servicio.consultarInventario(1, { parametros: { productos: ['1; DROP'] } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultarInventario(1, { parametros: { otra: 1 } }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('selector de productos: separadores Y/O y comodines literales', async () => {
    const { servicio, inventario } = crear({
      SEPARADOR_BUSQUEDA: '/',
      STOCK_SUPPORTS_SERVICES: '0',
    });
    await servicio.productosInventario(1, undefined);
    expect(inventario.buscarProductos).toHaveBeenLastCalledWith(1, false, null);
    await servicio.productosInventario(1, '  arroz ; pasta/50%  ');
    const [, , busqueda] = inventario.buscarProductos.mock.lastCall as unknown as [
      number,
      boolean,
      { texto: never; codigoBarras: string },
    ];
    const q = new MySqlDialect().sqlToQuery(busqueda.texto);
    const col = "CONCAT_WS(' ', p.ref, p.label, p.barcode)";
    expect(q.sql).toBe(`((${col} LIKE ?) OR (${col} LIKE ? AND ${col} LIKE ?))`);
    expect(q.params).toEqual(['%arroz%', '%pasta%', '%50\\%%']);
    expect(busqueda.codigoBarras).toBe('%arroz ; pasta/50\\%%');
    await expect(servicio.productosInventario(1, ['x'])).rejects.toMatchObject({ status: 400 });
  });
});
