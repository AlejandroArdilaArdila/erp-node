import { InformesComprasService } from '../compras/informes-compras.service.js';
import { InformesInventarioService } from '../inventario/informes-inventario.service.js';
import { InformesRentabilidadService } from '../rentabilidad/informes-rentabilidad.service.js';
import { VentasProductosMesService } from '../ventas/ventas-productos-mes.service.js';
import { VentasProductosService } from '../ventas/ventas-productos.service.js';
import { ConfigInformesService, leerConfigInforme } from './config-informes.service.js';

/** llx_const en memoria (entidad 1) y una transacción que registra lo escrito. */
function crearConfig(inicial: Record<string, string> = {}) {
  const tabla = new Map(Object.entries(inicial));
  const escritas: Array<[string, string, number]> = [];
  const constantes = {
    valores: vi.fn(async (nombres: string[]) => {
      const m = new Map<string, string>();
      for (const n of nombres) if (tabla.has(n)) m.set(n, tabla.get(n)!);
      return m;
    }),
    deEntidad: vi.fn(async (nombres: string[]) =>
      nombres.filter((n) => tabla.has(n)).map((n) => ({ nombre: n, valor: tabla.get(n)! })),
    ),
    guardar: vi.fn(async (_tx: unknown, nombre: string, valor: string, entidad: number) => {
      escritas.push([nombre, valor, entidad]);
      tabla.set(nombre, valor);
    }),
  };
  const transacciones = { ejecutar: vi.fn(async (f: (tx: unknown) => Promise<void>) => f({})) };
  const repositorio = { columnas: vi.fn(async () => new Set<string>()) };
  const config = new ConfigInformesService(
    repositorio as never,
    constantes as never,
    transacciones as never,
  );
  return { config, tabla, escritas, transacciones };
}

const nada = {} as never;

describe('Configuración del costo y el margen de los informes', () => {
  it('leerConfigInforme: valores válidos, opcionales y errores de Dolibarr', () => {
    const campos = {
      fuente: { valores: ['pmp', 'costo'], error: 'Opción de costo no válida.' },
      iva: { valores: ['sin', 'con'], opcional: true, error: 'Opción de IVA no válida.' },
    };
    expect(leerConfigInforme({ fuente: 'pmp' }, campos)).toEqual({ fuente: 'pmp' });
    expect(leerConfigInforme({ fuente: 'costo', iva: 'con' }, campos)).toEqual({
      fuente: 'costo',
      iva: 'con',
    });
    const error = (e: unknown) => {
      try {
        leerConfigInforme(e, campos);
      } catch (x) {
        return (x as { getResponse(): unknown }).getResponse();
      }
      return null;
    };
    expect(error({ fuente: 'x' })).toEqual({ error: 'Opción de costo no válida.' });
    expect(error({ iva: 'con' })).toEqual({ error: 'Opción de costo no válida.' });
    expect(error({ fuente: 'pmp', iva: 1 })).toEqual({ error: 'Opción de IVA no válida.' });
    expect(error({ fuente: 'pmp', sql: '1' })).toEqual({ error: 'Campo desconocido: sql.' });
    expect(error([])).toEqual({ error: 'Configuración inválida.' });
    expect(error(null)).toEqual({ error: 'Configuración inválida.' });
  });

  it('guardar escribe solo lo que cambia, en una transacción, y nada si no cambia nada', async () => {
    const { config, escritas, transacciones } = crearConfig({ A: '1', B: '2' });
    await config.guardar({ A: '1', B: '3', C: '4' }, 1);
    expect(escritas).toEqual([
      ['B', '3', 1],
      ['C', '4', 1],
    ]);
    expect(transacciones.ejecutar).toHaveBeenCalledTimes(1);
    await config.guardar({ A: '1' }, 1);
    expect(transacciones.ejecutar).toHaveBeenCalledTimes(1);
  });

  it('Ventas de productos: fuente e IVA; sin IVA en el cuerpo lo deja como estaba', async () => {
    const { config, tabla } = crearConfig({ INFORMES_VENTAS_PRODUCTOS_COSTO_IVA: 'con' });
    const s = new VentasProductosService(nada, config);
    const r = await s.guardarConfigCosto(1, { fuente: 'pmp' });
    expect(tabla.get('INFORMES_VENTAS_PRODUCTOS_COSTO')).toBe('pmp');
    expect(r).toMatchObject({ fuente: 'pmp', iva: 'con' });
    expect(await s.guardarConfigCosto(1, { fuente: 'periodo', iva: 'sin' })).toMatchObject({
      fuente: 'periodo',
      iva: 'sin',
    });
    await expect(s.guardarConfigCosto(1, { fuente: 'nada' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('Ventas por mes: sus constantes (VPPM) y sin "periodo"', async () => {
    const { config, tabla } = crearConfig();
    const s = new VentasProductosMesService(nada, config);
    expect(await s.guardarConfigCosto(1, { fuente: 'costo', iva: 'con' })).toMatchObject({
      fuente: 'costo',
      iva: 'con',
    });
    expect(tabla.get('INFORMES_VPPM_COSTO')).toBe('costo');
    expect(tabla.get('INFORMES_VPPM_COSTO_IVA')).toBe('con');
    await expect(s.guardarConfigCosto(1, { fuente: 'periodo' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('Inventario: fuente, IVA y almacenes; "venta" no es una fuente válida', async () => {
    const { config, tabla } = crearConfig();
    const s = new InformesInventarioService(nada, nada, nada, nada, config);
    expect(
      await s.guardarConfigCostoInventario(1, { fuente: 'pmp', iva: 'con', almacenes: 'suyos' }),
    ).toMatchObject({ fuente: 'pmp', iva: 'con', almacenes: 'suyos' });
    expect(tabla.get('INFORMES_INVENTARIO_ALMACENES')).toBe('suyos');
    await expect(
      s.guardarConfigCostoInventario(1, { fuente: 'pmp', almacenes: 'otros' }),
    ).rejects.toMatchObject({ response: { error: 'Opción de almacenes no válida.' } });
    await expect(s.guardarConfigCostoInventario(1, { fuente: 'venta' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('Utilidad real y Margen por producto: cada uno sus constantes', async () => {
    const { config, tabla } = crearConfig();
    const s = new InformesRentabilidadService(nada, nada, nada, nada, config);
    expect(
      await s.guardarConfigMargen('utilidad', 1, { fuente: 'pmp', forma: 'valor' }),
    ).toMatchObject({ fuente: 'pmp', forma: 'valor' });
    expect(
      await s.guardarConfigMargen('margen', 1, { fuente: 'costo', forma: 'pct' }),
    ).toMatchObject({ fuente: 'costo', forma: 'pct' });
    expect(Object.fromEntries(tabla)).toEqual({
      INFORMES_UTILIDAD_COSTO: 'pmp',
      INFORMES_UTILIDAD_TIPO: 'valor',
      INFORMES_MARGEN_COSTO: 'costo',
      INFORMES_MARGEN_TIPO: 'pct',
    });
    // Los dos campos son obligatorios, como en Dolibarr.
    await expect(s.guardarConfigMargen('margen', 1, { fuente: 'pmp' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('Compras por proveedor: precio y forma del margen', async () => {
    const { config, tabla } = crearConfig();
    const s = new InformesComprasService(nada, nada, nada, nada, nada, config);
    expect(await s.guardarConfigMargen(1, { precio: 'ultima_venta', tipo: 'valor' })).toMatchObject(
      { precio: 'ultima_venta', tipo: 'valor' },
    );
    expect(tabla.get('INFORMES_COMPRAS_MARGEN_PRECIO')).toBe('ultima_venta');
    await expect(s.guardarConfigMargen(1, { precio: 'otro', tipo: 'valor' })).rejects.toMatchObject(
      { status: 400 },
    );
  });
});
