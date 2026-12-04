import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { CategoriaGuardada, ElementoCategoria } from './categorias-web.repositorio.js';
import { CategoriasWebService, diferencias } from './categorias-web.service.js';

const actor = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const todo = () => true;

/** Árbol de productos: 5 Pasillos › 10 Bebidas › 11 Gaseosas; 20 Aseo (otra raíz). 90: cuenta. */
const CATEGORIAS: Record<number, CategoriaGuardada> = {
  5: cat(5, 'Pasillos', null, 0),
  10: cat(10, 'Bebidas', 5, 3),
  11: cat(11, 'Gaseosas', 10, 2),
  20: cat(20, 'Aseo', null, 0),
  90: { ...cat(90, 'BOLD', null, 1), tipo: 5 },
};

function cat(id: number, nombre: string, idPadre: number | null, total: number): CategoriaGuardada {
  return {
    id,
    tipo: 0,
    nombre,
    codigo: null,
    descripcion: null,
    color: null,
    idPadre,
    visible: true,
    posicion: 0,
    total,
    creado: null,
    modificado: null,
  };
}

const elem = (id: number, texto: string, detalle: string | null = null): ElementoCategoria => ({
  id,
  texto,
  detalle,
  activo: true,
});

function crear(
  o: {
    nombreUsado?: boolean;
    codigoDe?: string | null;
    otras?: string[];
    hijas?: Array<{ id: number; nombre: string }>;
    validos?: ElementoCategoria[];
    vinculados?: ElementoCategoria[];
    consts?: Record<string, string>;
  } = {},
) {
  const repo = {
    ejecutorLectura: () => 'DB',
    totalesPorTipo: vi.fn(async () => new Map([[0, 4]])),
    arbol: vi.fn(async () => [CATEGORIAS[5]]),
    tipoDe: vi.fn(async (_e: unknown, id: number) => CATEGORIAS[id]?.tipo ?? null),
    ficha: vi.fn(async (_e: unknown, id: number) =>
      CATEGORIAS[id] ? { ...CATEGORIAS[id] } : null,
    ),
    bloquear: vi.fn(),
    ancestros: vi.fn(async (_e: unknown, id: number | null) => {
      const cadena: Array<{ id: number; nombre: string }> = [];
      for (let x = id; x; x = CATEGORIAS[x]?.idPadre ?? null) {
        cadena.push({ id: x, nombre: CATEGORIAS[x]?.nombre ?? '' });
      }
      return cadena;
    }),
    nombreEnUso: vi.fn(async () => o.nombreUsado ?? false),
    codigoEnUso: vi.fn(async () => o.codigoDe ?? null),
    // La ficha que se devuelve después de crear es una que ya existe en el falso.
    crear: vi.fn(async () => 11),
    actualizar: vi.fn(),
    hijas: vi.fn(async () => o.hijas ?? []),
    subarbol: vi.fn(async (_e: unknown, id: number) => (id === 10 ? [10, 11] : [id])),
    idsElementosDe: vi.fn(async () => [100, 101]),
    otrasReferencias: vi.fn(async () => o.otras ?? []),
    eliminar: vi.fn(),
    elementos: vi.fn(async () => ({ total: 0, elementos: [] })),
    candidatos: vi.fn(async () => []),
    elementosValidos: vi.fn(async () => o.validos ?? []),
    vinculados: vi.fn(async () => o.vinculados ?? []),
    vincular: vi.fn(),
    desvincular: vi.fn(),
    registrarCambios: vi.fn(),
  };
  const productos = { marcarDatosTienda: vi.fn() };
  const consts: Record<string, string> = {
    MAIN_MODULE_PRODUCT: '1',
    MAIN_MODULE_BANQUE: '1',
    ...o.consts,
  };
  const servicio = new CategoriasWebService(
    repo as never,
    {
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    { valores: async (n: string[]) => new Map(n.map((k) => [k, consts[k] ?? ''])) } as never,
    productos as never,
    { ahora: () => new Date(2026, 11, 1, 12, 0, 0) },
  );
  return { servicio, repo, productos };
}

/** Texto `error` del cuerpo de la excepción HTTP. */
async function errorDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return ((e as { getResponse?: () => { error?: string } }).getResponse?.() ?? {}).error ?? '';
  }
  return '(sin error)';
}

const cambiosDe = (repo: ReturnType<typeof crear>['repo'], k = 0) =>
  (repo.registrarCambios.mock.calls[k] as unknown[] | undefined)?.[1] as {
    card: string;
    cambios: Array<{ campo: string; antes: string; despues: string }>;
  };

describe('tipos', () => {
  it('solo los de módulos encendidos (usuarios siempre), con sus permisos', async () => {
    const { servicio } = crear();
    const tipos = await servicio.tipos(actor, (p) => p === 'produit.lire');
    expect(tipos.map((t) => t.clave)).toEqual(['producto', 'cuenta', 'usuario']);
    expect(tipos[0]).toMatchObject({ total: 4, verElementos: true, vincular: false });
  });

  it('el árbol de un tipo apagado o inventado es 400', async () => {
    const { servicio } = crear();
    await expect(servicio.arbol(actor, 'bodega')).rejects.toBeInstanceOf(BadRequestException);
    await expect(servicio.arbol(actor, 'x')).rejects.toBeInstanceOf(BadRequestException);
    expect(await servicio.arbol(actor, 'producto')).toEqual([
      { ...CATEGORIAS[5], tipo: 'producto' },
    ]);
  });
});

describe('ficha', () => {
  it('con la ruta desde la raíz', async () => {
    const { servicio } = crear();
    const f = await servicio.ficha(actor, 11, todo);
    expect(f.ruta.map((r) => r.nombre)).toEqual(['Pasillos', 'Bebidas']);
    expect(f.tipo).toBe('producto');
  });

  it('inexistente → 404', async () => {
    const { servicio } = crear();
    await expect(servicio.ficha(actor, 999, todo)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('crear y editar', () => {
  it('crea con auditoría de todo lo que tiene (color sin #, en minúscula)', async () => {
    const { servicio, repo } = crear();
    await servicio.crear(
      actor,
      { tipo: 'producto', nombre: ' Lácteos ', idPadre: 10, color: '#AABBCC' },
      todo,
    );
    expect(repo.crear).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ nombre: 'Lácteos', color: 'aabbcc', idPadre: 10, visible: true }),
      { tipo: 0, entity: 1, idAutor: 4, ahora: '2026-12-01 12:00:00' },
    );
    const a = cambiosDe(repo);
    expect(a.card).toBe('/categories/edit.php');
    expect(a.cambios).toEqual(
      expect.arrayContaining([
        { campo: 'type', etiqueta: 'Tipo', antes: '', despues: 'Productos y servicios' },
        { campo: 'fk_parent', etiqueta: 'Categoría padre', antes: '', despues: 'Bebidas' },
        { campo: 'color', etiqueta: 'Color', antes: '', despues: '#aabbcc' },
      ]),
    );
  });

  it('nombre repetido en el mismo nivel → 409 (revisado dentro del candado)', async () => {
    const { servicio, repo } = crear({ nombreUsado: true });
    await expect(
      servicio.crear(actor, { tipo: 'producto', nombre: 'Bebidas', idPadre: 5 }, todo),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('código rápido: en mayúsculas, vacío = sin código; formato inválido → 400', async () => {
    const { servicio, repo } = crear();
    await servicio.crear(actor, { tipo: 'producto', nombre: 'X', codigo: ' beb01 ' }, todo);
    expect((repo.crear.mock.calls as unknown as unknown[][])[0]?.[1]).toMatchObject({
      codigo: 'BEB01',
    });
    expect(repo.codigoEnUso).toHaveBeenCalledWith('TX', {
      tipo: 0,
      codigo: 'BEB01',
      entity: 1,
      excepto: null,
    });
    await servicio.crear(actor, { tipo: 'producto', nombre: 'Y', codigo: '' }, todo);
    expect((repo.crear.mock.calls as unknown as unknown[][])[1]?.[1]).toMatchObject({
      codigo: null,
    });
    for (const codigo of ['ABCDEFGH', 'BEB 01', 'AÑO', 'B-1']) {
      expect(
        await errorDe(servicio.crear(actor, { tipo: 'producto', nombre: 'Z', codigo }, todo)),
      ).toContain('Código rápido');
    }
  });

  it('código rápido repetido en el mismo tipo → 409 con la categoría que lo tiene', async () => {
    const { servicio, repo } = crear({ codigoDe: 'Gaseosas' });
    expect(
      await errorDe(servicio.crear(actor, { tipo: 'producto', nombre: 'X', codigo: 'GAS' }, todo)),
    ).toBe('El código rápido GAS ya lo tiene la categoría "Gaseosas".');
    expect(repo.crear).not.toHaveBeenCalled();
    // Al editar se excluye la propia categoría.
    await errorDe(servicio.actualizar(actor, 10, { nombre: 'Bebidas', codigo: 'GAS' }, todo));
    expect(repo.codigoEnUso).toHaveBeenLastCalledWith('TX', {
      tipo: 0,
      codigo: 'GAS',
      entity: 1,
      excepto: 10,
    });
  });

  it('padre de otro tipo, ella misma o una descendiente → 400', async () => {
    const { servicio, repo } = crear();
    expect(
      await errorDe(servicio.crear(actor, { tipo: 'producto', nombre: 'X', idPadre: 90 }, todo)),
    ).toContain('otro tipo');
    expect(
      await errorDe(servicio.actualizar(actor, 10, { nombre: 'Bebidas', idPadre: 10 }, todo)),
    ).toContain('propio padre');
    expect(
      await errorDe(servicio.actualizar(actor, 10, { nombre: 'Bebidas', idPadre: 11 }, todo)),
    ).toContain('subcategorías');
    expect(repo.actualizar).not.toHaveBeenCalled();
  });

  it('color inválido → 400', async () => {
    const { servicio } = crear();
    await expect(
      servicio.crear(actor, { tipo: 'producto', nombre: 'X', color: 'rojo' }, todo),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sin cambios no escribe ni audita', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 11, { nombre: 'Gaseosas', idPadre: 10 }, todo);
    expect(repo.actualizar).not.toHaveBeenCalled();
    expect(repo.registrarCambios).not.toHaveBeenCalled();
  });

  it('renombrar una de productos reenvía a la tienda los productos de su subárbol', async () => {
    const { servicio, repo, productos } = crear();
    await servicio.actualizar(actor, 10, { nombre: 'Bebidas frías', idPadre: 5 }, todo);
    expect(repo.subarbol).toHaveBeenCalledWith('TX', 10);
    expect(productos.marcarDatosTienda).toHaveBeenCalledWith('TX', [100, 101]);
    expect(cambiosDe(repo).cambios).toEqual([
      { campo: 'label', etiqueta: 'Etiqueta', antes: 'Bebidas', despues: 'Bebidas frías' },
    ]);
  });

  it('cambiar solo el color no reenvía productos', async () => {
    const { servicio, productos } = crear();
    await servicio.actualizar(actor, 10, { nombre: 'Bebidas', idPadre: 5, color: 'ff0000' }, todo);
    expect(productos.marcarDatosTienda).not.toHaveBeenCalled();
  });
});

describe('eliminar', () => {
  it('con elementos o promociones → 409 con el motivo, sin borrar', async () => {
    const { servicio, repo } = crear({ otras: ['promociones'] });
    const r = await servicio.eliminable(actor, 10);
    expect(r.eliminable).toBe(false);
    expect(r.motivos).toEqual([
      '3 elementos (productos y servicios): quítelos en la pestaña Elementos',
      'promociones',
    ]);
    await expect(servicio.eliminar(actor, 10)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.eliminar).not.toHaveBeenCalled();
  });

  it('vacía: sus subcategorías pasan al padre y sus productos se reenvían a la tienda', async () => {
    const { servicio, repo, productos } = crear({ hijas: [{ id: 11, nombre: 'Gaseosas' }] });
    CATEGORIAS[10] = { ...cat(10, 'Bebidas', 5, 0) };
    try {
      await servicio.eliminar(actor, 10);
    } finally {
      CATEGORIAS[10] = cat(10, 'Bebidas', 5, 3);
    }
    expect(repo.eliminar).toHaveBeenCalledWith('TX', 10, expect.objectContaining({ tipo: 0 }), 5);
    expect(repo.idsElementosDe).toHaveBeenCalledWith('TX', expect.anything(), [11]);
    expect(productos.marcarDatosTienda).toHaveBeenCalledWith('TX', [100, 101]);
    expect(cambiosDe(repo).cambios).toEqual(
      expect.arrayContaining([
        { campo: 'label', etiqueta: 'Etiqueta', antes: 'Bebidas', despues: '' },
        {
          campo: 'subcategoria',
          etiqueta: 'Subcategoría (pasa al padre)',
          antes: 'Gaseosas',
          despues: '',
        },
      ]),
    );
  });
});

describe('elementos', () => {
  it('ver exige el permiso del módulo del elemento', async () => {
    const { servicio } = crear();
    await expect(servicio.elementos(actor, 10, {}, () => false)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('agregar: solo los nuevos, auditados uno por uno y a la cola de la tienda', async () => {
    const { servicio, repo, productos } = crear({
      validos: [elem(101, '25154', 'Aceite'), elem(100, '25153', 'Agua')],
      vinculados: [elem(101, '25154', 'Aceite')],
    });
    const r = await servicio.vincular(actor, 10, { ids: [101, 100, 100] }, todo);
    expect(r).toEqual({ agregados: 1 });
    expect(repo.vincular).toHaveBeenCalledWith('TX', expect.anything(), 10, [100]);
    expect(productos.marcarDatosTienda).toHaveBeenCalledWith('TX', [100]);
    const a = cambiosDe(repo);
    expect(a.card).toBe('/categories/viewcat.php');
    expect(a.cambios).toEqual([
      {
        campo: 'elem_100',
        etiqueta: 'Elemento (Productos y servicios)',
        antes: '',
        despues: '25153 - Agua',
      },
    ]);
  });

  it('agregar un elemento que no existe o no es del tipo → 400', async () => {
    const { servicio, repo } = crear({ validos: [] });
    await expect(servicio.vincular(actor, 10, { ids: [7] }, todo)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repo.vincular).not.toHaveBeenCalled();
  });

  it('agregar sin el permiso del módulo → 403', async () => {
    const { servicio } = crear();
    await expect(
      servicio.vincular(actor, 10, { ids: [1] }, (p) => p !== 'produit.creer'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('quitar de una cuenta bancaria: auditado, sin tocar la tienda', async () => {
    const { servicio, repo, productos } = crear({ vinculados: [elem(3, 'Bancolombia', 'BCO')] });
    expect(await servicio.desvincular(actor, 90, { ids: [3, 4] }, todo)).toEqual({ quitados: 1 });
    expect(repo.desvincular).toHaveBeenCalledWith('TX', expect.anything(), 90, [3]);
    expect(productos.marcarDatosTienda).not.toHaveBeenCalled();
    expect(cambiosDe(repo).cambios[0]).toMatchObject({ antes: 'Bancolombia - BCO', despues: '' });
  });
});

describe('diferencias', () => {
  it('valores legibles como la foto de integros', () => {
    const d = {
      nombre: 'A',
      codigo: 'BEB01',
      descripcion: null,
      color: 'ff0000',
      idPadre: 5,
      visible: false,
      posicion: 2,
    };
    expect(diferencias(null, d, null, 'Pasillos')).toEqual([
      { campo: 'label', etiqueta: 'Etiqueta', antes: '', despues: 'A' },
      { campo: 'codigo', etiqueta: 'Código rápido', antes: '', despues: 'BEB01' },
      { campo: 'color', etiqueta: 'Color', antes: '', despues: '#ff0000' },
      { campo: 'fk_parent', etiqueta: 'Categoría padre', antes: '', despues: 'Pasillos' },
      { campo: 'position', etiqueta: 'Posición', antes: '', despues: '2' },
      { campo: 'visible', etiqueta: 'Visible', antes: '', despues: 'No' },
    ]);
  });
});
