import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { CategoriasTiendaRepositorio } from './categorias-tienda.repositorio.js';
import {
  CategoriasTiendaService,
  normalizarNombreTienda,
  sugerirCategoriaTienda,
} from './categorias-tienda.service.js';
import type { CategoriaDeLaTienda, TiendaConfigService } from './tienda-config.service.js';

const actor = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const noAdmin = { ...actor, admin: false } as UsuarioAutenticado;

const TIENDA: CategoriaDeLaTienda[] = [
  {
    slug: 'despensa',
    nombre: 'Despensa',
    subcategorias: [
      { slug: 'arroz', nombre: 'Arroz' },
      { slug: 'lacteos', nombre: 'Lácteos' },
    ],
  },
  { slug: 'aseo', nombre: 'Aseo', subcategorias: [] },
];

// 1 E-commerce (raíz) › 2 Lácteos, 3 Aseo › 4 Arroz. 5 Ropa fuera de la raíz.
const ERP = [
  { id: 1, nombre: 'E-commerce', idPadre: 0, total: 0 },
  { id: 2, nombre: 'LACTEOS', idPadre: 1, total: 4 },
  { id: 3, nombre: 'Aseo', idPadre: 1, total: 0 },
  { id: 4, nombre: 'Arroz', idPadre: 3, total: 2 },
  { id: 5, nombre: 'Ropa', idPadre: 0, total: 9 },
];

type Asoc = { idCategoria: number; categoria: string; subcategoria: string; auto: boolean };

function crear(
  asociaciones: Asoc[] = [],
  raiz = '1',
  tienda: CategoriaDeLaTienda[] | null = TIENDA,
) {
  const guardadas: Asoc[] = [];
  const repo = {
    asociaciones: vi.fn(async () => asociaciones),
    guardar: vi.fn(async (_tx: unknown, a: Asoc) => {
      guardadas.push(a);
    }),
    marcarDatosDeCategorias: vi.fn(async (_tx: unknown, ids: number[]) => ids.length * 10),
  };
  const servicio = new CategoriasTiendaService(
    repo as unknown as CategoriasTiendaRepositorio,
    {
      arbolTienda: vi.fn(async () => ({
        categorias: tienda,
        error: tienda ? null : 'sin conexión',
      })),
    } as unknown as TiendaConfigService,
    {
      valores: vi.fn(async () => new Map([['INTEGROSECOMMERCE_CATEGORIA_RAIZ', raiz]])),
    } as unknown as ConstantesService,
    {
      ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
    } as unknown as TransaccionesLegado,
  );
  return { servicio, guardadas, repo };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getResponse(): { error: string } }) => e.getResponse().error,
  );

describe('CategoriasTiendaService (integrosecommerce/admin/categorias.php)', () => {
  it('normaliza y sugiere como integrosecommerce_norm y autoMapCategories', () => {
    expect(normalizarNombreTienda(' Lácteos & Huevos ')).toBe('lacteos-huevos');
    expect(sugerirCategoriaTienda('LACTEOS', TIENDA)).toEqual({
      categoria: 'despensa',
      subcategoria: 'lacteos',
    });
    expect(sugerirCategoriaTienda('aseo', TIENDA)).toEqual({ categoria: 'aseo', subcategoria: '' });
    expect(sugerirCategoriaTienda('Ropa', TIENDA)).toBeNull();
  });

  it('solo administradores', async () => {
    const { servicio } = crear();
    expect(await error(servicio.pantalla(noAdmin, ERP))).toBe('No autorizado');
    expect(await error(servicio.guardar(noAdmin, { cambios: [] }, ERP))).toBe('No autorizado');
    expect(await error(servicio.asociarPorNombre(noAdmin, ERP))).toBe('No autorizado');
  });

  it('lista solo lo que está dentro de la raíz, sin la raíz, con su ruta', async () => {
    const { servicio } = crear([
      { idCategoria: 4, categoria: 'despensa', subcategoria: 'arroz', auto: true },
    ]);
    const p = await servicio.pantalla(actor, ERP);
    expect(p.filas.map((f) => f.id)).toEqual([4, 3, 2]);
    expect(p.filas.find((f) => f.id === 4)).toMatchObject({
      ruta: 'E-commerce › Aseo › Arroz',
      valor: 'despensa/arroz',
      auto: true,
    });
    expect(p.sinAsociar).toBe(1);
    expect(p.conRaiz).toBe(true);
  });

  it('sin raíz lista todas', async () => {
    const { servicio } = crear([], '');
    expect((await servicio.pantalla(actor, ERP)).filas).toHaveLength(5);
  });

  it('guarda solo lo que cambia y deja pendientes sus productos', async () => {
    const { servicio, guardadas, repo } = crear([
      { idCategoria: 4, categoria: 'despensa', subcategoria: 'arroz', auto: true },
    ]);
    const r = await servicio.guardar(
      actor,
      {
        cambios: [
          { id: 4, valor: 'despensa/arroz' },
          { id: 2, valor: 'despensa/lacteos' },
          { id: 3, valor: 'aseo/' },
        ],
      },
      ERP,
    );
    expect(guardadas.map((g) => g.idCategoria)).toEqual([2, 3]);
    expect(guardadas.every((g) => !g.auto)).toBe(true);
    expect(repo.marcarDatosDeCategorias).toHaveBeenCalledWith('tx', [2, 3]);
    expect(r.mensaje).toBe(
      '2 categorías actualizadas. 20 productos quedaron pendientes de enviar.',
    );
  });

  it('quitar la asociación guarda vacío; sin reenviar no marca productos', async () => {
    const { servicio, guardadas, repo } = crear([
      { idCategoria: 4, categoria: 'despensa', subcategoria: 'arroz', auto: false },
    ]);
    await servicio.guardar(actor, { cambios: [{ id: 4, valor: '' }], reenviar: false }, ERP);
    expect(guardadas).toEqual([{ idCategoria: 4, categoria: '', subcategoria: '', auto: false }]);
    expect(repo.marcarDatosDeCategorias).not.toHaveBeenCalled();
  });

  it('rechaza una categoría de la tienda que no existe o una del ERP fuera de la raíz', async () => {
    const { servicio, guardadas } = crear();
    expect(
      await error(servicio.guardar(actor, { cambios: [{ id: 2, valor: 'despensa/x' }] }, ERP)),
    ).toMatch(/no existe/);
    expect(
      await error(servicio.guardar(actor, { cambios: [{ id: 5, valor: 'aseo/' }] }, ERP)),
    ).toMatch(/no se puede asociar/);
    expect(guardadas).toHaveLength(0);
  });

  it('sin conexión a la tienda no guarda', async () => {
    const { servicio } = crear([], '1', null);
    expect(await error(servicio.guardar(actor, { cambios: [] }, ERP))).toMatch(/sin conexión/);
    expect(await error(servicio.asociarPorNombre(actor, ERP))).toMatch(/sin conexión/);
  });

  it('asocia por nombre solo las que no tienen, marcadas como automáticas', async () => {
    const { servicio, guardadas } = crear([
      { idCategoria: 2, categoria: 'despensa', subcategoria: 'arroz', auto: false },
    ]);
    const r = await servicio.asociarPorNombre(actor, ERP);
    expect(guardadas).toEqual([
      { idCategoria: 3, categoria: 'aseo', subcategoria: '', auto: true },
      { idCategoria: 4, categoria: 'despensa', subcategoria: 'arroz', auto: true },
    ]);
    expect(r.asociadas).toBe(2);
  });
});
