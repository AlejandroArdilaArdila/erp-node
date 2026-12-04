import { BadRequestException } from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  ComprasSugeridasRepositorio,
  limpiarDecimal,
  type ParametrosComprasSugeridas,
} from './compras-sugeridas.repositorio.js';
import { ComprasSugeridasService, rutas } from './compras-sugeridas.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const ARBOL = [
  { id: 1, nombre: 'Norte', idPadre: 0, abierto: true },
  { id: 2, nombre: 'Sur', idPadre: 0, abierto: true },
  { id: 3, nombre: 'N-Bodega', idPadre: 1, abierto: true },
  { id: 4, nombre: 'S-Bodega A', idPadre: 2, abierto: true },
  { id: 5, nombre: 'S-Bodega B', idPadre: 2, abierto: true },
  { id: 6, nombre: 'S-Cerrada', idPadre: 2, abierto: false },
];

function crear(
  o: { porAlmacen?: boolean; sede?: number; constantes?: Record<string, string> } = {},
) {
  const repositorio = {
    consultar: vi.fn().mockResolvedValue({ filas: [], total: 0 }),
    estructura: vi.fn().mockResolvedValue({
      impuestos: { proveedor: [], factura: [], ficha: [] },
      tablas: { preciosModulo: true, formulas: true, excluidos: true },
    }),
    categorias: vi.fn().mockResolvedValue([]),
  };
  const constantes = {
    valores: vi.fn(async () => new Map(Object.entries(o.constantes ?? {}))),
  };
  const alcances = { comprasPorAlmacen: vi.fn().mockResolvedValue(o.porAlmacen ?? false) };
  const almacenes = {
    todosConEstado: vi.fn().mockResolvedValue(ARBOL),
    sucursalDeUsuario: vi.fn().mockResolvedValue(o.sede ?? 0),
  };
  const reloj = { ahora: () => new Date(2026, 11, 4, 8, 30, 0) };
  const servicio = new ComprasSugeridasService(
    repositorio as never,
    constantes as never,
    alcances as never,
    almacenes as never,
    reloj,
  );
  return { servicio, repositorio };
}
const parametros = (r: ReturnType<typeof crear>['repositorio']) =>
  (r.consultar.mock.calls[0] as [ParametrosComprasSugeridas])[0];
const nadie = () => false;
const cualquiera = (p: string) => p === 'integros.almacenes.cualquiera';

describe('ComprasSugeridasService', () => {
  it('sin compras por almacén: un cálculo global, hora local y la fuente por defecto (PMP)', async () => {
    const { servicio, repositorio } = crear();
    await servicio.consultar(USUARIO, {}, nadie);
    const p = parametros(repositorio);
    expect(p.ramas).toEqual([{ idAlmacen: 0, etiqueta: null, bodegas: null }]);
    expect(p.ahora).toBe('2026-12-04 08:30:00');
    expect(p.fuente).toBe('pmp');
    expect(p.conIva).toBe(false);
    expect(p.tipoMargen).toBe('utilidad');
    expect(p.periodo).toEqual({
      tipo: 'fijo',
      ventana: 56,
      divisor: 8,
      reciente: 28,
      critico: 7,
      alerta: 14,
    });
  });

  it('fuente y margen de la configuración; una fuente desconocida cae a PMP', async () => {
    const a = crear({
      constantes: {
        INTEGROS_COMPRAS_SUGERIDAS_PRECIO: 'ultima_factura',
        PRECIOS_TIPO_MARGEN: 'rentabilidad',
      },
    });
    await a.servicio.consultar(USUARIO, {}, nadie);
    expect(parametros(a.repositorio)).toMatchObject({
      fuente: 'ultima_factura',
      conIva: true,
      tipoMargen: 'rentabilidad',
    });
    const b = crear({ constantes: { INTEGROS_COMPRAS_SUGERIDAS_PRECIO: 'otra' } });
    await b.servicio.consultar(USUARIO, {}, nadie);
    expect(parametros(b.repositorio).fuente).toBe('pmp');
  });

  it('regresión: el rango incluye el último día (integros lo dejaba por fuera)', async () => {
    const { servicio, repositorio } = crear();
    await servicio.consultar(
      USUARIO,
      { parametros: { periodo: '15d', fechaInicio: '2026-11-01', fechaFin: '2026-11-30' } },
      nadie,
    );
    expect(parametros(repositorio).periodo).toEqual({
      tipo: 'rango',
      inicio: '2026-11-01',
      finExclusivo: '2026-12-01',
      dias: 30,
      unidad: 15,
      critico: 15,
      alerta: 30,
    });
  });

  it('rango incompleto, al revés o de más de tres años: 400', async () => {
    const { servicio } = crear();
    for (const p of [
      { fechaInicio: '2026-11-01' },
      { fechaInicio: '2026-11-02', fechaFin: '2026-11-01' },
      { fechaInicio: '2020-01-01', fechaFin: '2026-01-01' },
      { periodo: 'año' },
      { otro: 1 },
    ]) {
      await expect(servicio.consultar(USUARIO, { parametros: p }, nadie)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it('usuario sin "cualquiera": anclado a su sede y sus hijos (de cualquier estado)', async () => {
    const { servicio, repositorio } = crear({ porAlmacen: true, sede: 2 });
    await servicio.consultar(USUARIO, { parametros: { almacenes: [1] } }, nadie);
    expect(parametros(repositorio).ramas).toEqual([
      { idAlmacen: 2, etiqueta: 'Sur', bodegas: [2, 4, 5, 6] },
    ]);
  });

  it('con "cualquiera" y varias sedes sin elegir: pide almacén y no calcula', async () => {
    const { servicio, repositorio } = crear({ porAlmacen: true });
    const r = await servicio.consultar(USUARIO, {}, cualquiera);
    expect(r).toEqual({ filas: [], total: 0, almacenRequerido: true });
    expect(repositorio.consultar).not.toHaveBeenCalled();
  });

  it('elegidos: sede con un solo hijo va directo al hijo; un hijo suelto, con su ruta', async () => {
    const { servicio, repositorio } = crear({ porAlmacen: true });
    await servicio.consultar(USUARIO, { parametros: { almacenes: [1, 3, 5, 99] } }, cualquiera);
    expect(parametros(repositorio).ramas).toEqual([
      { idAlmacen: 3, etiqueta: 'Norte / N-Bodega', bodegas: [1, 3] },
      { idAlmacen: 5, etiqueta: 'Sur / S-Bodega B', bodegas: [5] },
    ]);
  });

  it('opciones: sedes con sus hijos abiertos y obligatorio con más de una sede', async () => {
    const { servicio } = crear({ porAlmacen: true });
    const o = await servicio.opciones(USUARIO, cualquiera);
    expect(o.almacenes.modo).toBe('elegir');
    expect(o.almacenes.obligatorio).toBe(true);
    expect(o.almacenes.opciones[1]).toEqual({
      id: 2,
      nombre: 'Sur',
      hijos: [
        { id: 4, nombre: 'S-Bodega A' },
        { id: 5, nombre: 'S-Bodega B' },
      ],
    });
  });
});

describe('rutas de categorías', () => {
  it('"Padre / Hija" en orden alfabético', () => {
    expect(
      rutas([
        { id: 2, nombre: 'Lácteos', idPadre: 1 },
        { id: 1, nombre: 'Alimentos', idPadre: 0 },
      ]),
    ).toEqual([
      { id: 1, nombre: 'Alimentos' },
      { id: 2, nombre: 'Alimentos / Lácteos' },
    ]);
  });
});

describe('ComprasSugeridasRepositorio (SQL)', () => {
  const base: ParametrosComprasSugeridas = {
    entidad: 1,
    ahora: '2026-12-04 08:30:00',
    periodo: { tipo: 'fijo', ventana: 56, divisor: 8, reciente: 28, critico: 7, alerta: 14 },
    ramas: [{ idAlmacen: 0, etiqueta: null, bodegas: null }],
    fuente: 'pmp',
    conIva: false,
    tipoMargen: 'utilidad',
    impuestos: { proveedor: ['icui'], factura: [], ficha: [] },
    tablas: { preciosModulo: true, formulas: true, excluidos: true },
    ocultarDescodificados: false,
    categoriasProducto: [],
    categoriasProveedor: [],
    soloPendientes: false,
  };
  async function sqlDe(p: ParametrosComprasSugeridas) {
    let consulta: unknown;
    const db = {
      execute: vi.fn(async (c: unknown) => {
        consulta ??= c;
        return [[]];
      }),
    };
    await new ComprasSugeridasRepositorio(db as never).consultar(p, {
      desde: 0,
      cantidad: 50,
      orden: null,
      filtros: [],
    });
    return new MySqlDialect().sqlToQuery(consulta as never);
  }

  it('regresión: la sugerencia resta lo que está en camino en órdenes abiertas', async () => {
    const q = await sqlDe(base);
    expect(q.sql).toContain('- v.stock_actual - v.en_camino, 0) AS sugerencia');
    expect(q.sql).toContain('o.fk_statut IN (1, 2, 3, 4)');
  });

  it('regresión: el mejor precio de proveedor es uno solo (desempate por id)', async () => {
    const q = await sqlDe({ ...base, fuente: 'mejor_proveedor' });
    expect(q.sql).toContain('ROW_NUMBER() OVER (PARTITION BY pfp.fk_product ORDER BY');
    expect(q.sql).toMatch(/pfp\.rowid\) AS fila/);
  });

  it('regresión: los productos y las órdenes son de la empresa del usuario', async () => {
    const q = await sqlDe(base);
    expect(q.sql).toContain('p.entity IN (0, ?)');
    expect(q.sql).toContain('o.entity IN (0, ?)');
  });

  it('la ventana se mide desde la hora local que pasa el servicio, no NOW() de MySQL', async () => {
    const q = await sqlDe(base);
    expect(q.sql).not.toContain('NOW()');
    expect(q.params).toContain('2026-12-04 08:30:00');
  });

  it('rango: hasta el día siguiente al último, sin incluirlo', async () => {
    const q = await sqlDe({
      ...base,
      periodo: {
        tipo: 'rango',
        inicio: '2026-11-01',
        finExclusivo: '2026-12-01',
        dias: 30,
        unidad: 15,
        critico: 15,
        alerta: 30,
      },
    });
    expect(q.sql).toContain('datem < CAST(? AS DATE)');
    expect(q.params).toContain('2026-12-01');
  });

  it('con almacén: stock, consumo y órdenes de sus bodegas', async () => {
    const q = await sqlDe({ ...base, ramas: [{ idAlmacen: 2, etiqueta: 'Sur', bodegas: [2, 4] }] });
    expect(q.sql).toContain('WHERE fk_entrepot IN (?, ?)');
    expect(q.sql).toContain('oe.fk_almacen_compra IN (?, ?)');
  });

  it('varias ramas: una fila por producto con el reparto por sede', async () => {
    const q = await sqlDe({
      ...base,
      ramas: [
        { idAlmacen: 2, etiqueta: 'Sur', bodegas: [2] },
        { idAlmacen: 1, etiqueta: 'Norte', bodegas: [1] },
      ],
    });
    expect(q.sql).toContain('UNION ALL');
    expect(q.sql).toContain('GROUP BY s.rowid');
    expect(q.sql).toContain('t.reparto AS reparto');
  });

  it('sin el módulo de precios ni las fórmulas no se unen esas tablas', async () => {
    const q = await sqlDe({
      ...base,
      tablas: { preciosModulo: false, formulas: false, excluidos: false },
    });
    expect(q.sql).not.toContain('integros_productos_precios');
    expect(q.sql).not.toContain('informes_proveedor_formula');
    expect(q.sql).not.toContain('informes_productos_servicios_excluidos');
  });
});

describe('limpiarDecimal', () => {
  it('quita ceros de más', () => {
    expect(limpiarDecimal('12.50000')).toBe('12.5');
    expect(limpiarDecimal('3.0')).toBe('3');
    expect(limpiarDecimal('40')).toBe('40');
    expect(limpiarDecimal(null)).toBe('0');
  });
});
