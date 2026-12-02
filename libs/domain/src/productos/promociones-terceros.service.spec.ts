import { BadRequestException, ConflictException } from '@nestjs/common';
import { cualTerceros, PromocionesTercerosService } from './promociones-terceros.service.js';

const actor = { id: 7, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

function crear(p: { status: number; tipo: number; clientes: number; proveedores: number } | null) {
  const repo = {
    promocion: vi.fn(async () => p),
    validos: vi.fn(async (_tx: unknown, _c: string, ids: number[]) => ids),
    coincidentes: vi.fn(async () => [1, 2, 3]),
    elegidos: vi.fn(async () => new Set([1, 9])),
    agregar: vi.fn(),
    quitar: vi.fn(),
    productosSoloDe: vi.fn(async () => [50]),
    categoriasValidas: vi.fn(async (_tx: unknown, _c: string, ids: number[]) => ids),
    categoriasElegidas: vi.fn(async () => new Set<number>()),
    agregarCategorias: vi.fn(),
    quitarCategorias: vi.fn(),
    auditar: vi.fn(),
  };
  const productos = { quitarPaso4: vi.fn(), auditar: vi.fn() };
  const auditoria = { antes: vi.fn(async () => ({})), registrar: vi.fn() };
  const estado = { avisarGuardada: vi.fn() };
  const s = new PromocionesTercerosService(
    repo as never,
    productos as never,
    { ejecutar: async (fn: (tx: unknown) => unknown) => fn('TX') } as never,
    auditoria as never,
    estado as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { s, repo, productos, auditoria, estado };
}
const error = async (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e);

describe('PromocionesTercerosService', () => {
  it('solo clientes o proveedores', () => {
    expect(cualTerceros('clientes')).toBe('clientes');
    expect(() => cualTerceros('otros')).toThrow(BadRequestException);
  });

  it('activa o modo distinto en el paso 1 → 409 sin escribir', async () => {
    const activa = crear({ status: 2, tipo: 1, clientes: 3, proveedores: 3 });
    expect(
      await error(activa.s.terceros(actor, 3, 'clientes', { accion: 'agregar', ids: [4] })),
    ).toBeInstanceOf(ConflictException);
    const todos = crear({ status: 1, tipo: 1, clientes: 1, proveedores: 3 });
    const e = (await error(
      todos.s.terceros(actor, 3, 'clientes', { accion: 'agregar', ids: [4] }),
    )) as ConflictException;
    expect(JSON.stringify(e.getResponse())).toContain('no aplica a clientes elegidos');
    const cat = crear({ status: 1, tipo: 1, clientes: 3, proveedores: 3 });
    expect(
      await error(cat.s.cambiarCategorias(actor, 3, 'clientes', { accion: 'agregar', ids: [4] })),
    ).toBeInstanceOf(ConflictException);
    for (const x of [activa, todos, cat]) expect(x.repo.agregar).not.toHaveBeenCalled();
  });

  it('agregar solo los nuevos y auditar cada uno', async () => {
    const { s, repo } = crear({ status: 1, tipo: 1, clientes: 3, proveedores: 1 });
    const r = await s.terceros(actor, 3, 'clientes', { accion: 'agregar', busqueda: 'x' });
    expect(repo.coincidentes).toHaveBeenCalledWith('TX', 'clientes', 'x');
    expect(repo.agregar).toHaveBeenCalledWith('TX', 3, 'clientes', [2, 3]);
    expect(repo.auditar).toHaveBeenCalledWith('TX', 3, 7, '2026-12-02 10:00:00', [
      ['Cliente', 2, 'Agregado', null],
      ['Cliente', 3, 'Agregado', null],
    ]);
    expect(r).toEqual({ cambios: 2, productosRetirados: 0 });
  });

  it('quitar un proveedor retira solo los productos de esta promoción que solo él surte', async () => {
    const { s, repo, productos, estado } = crear({
      status: 3,
      tipo: 4,
      clientes: 1,
      proveedores: 3,
    });
    const r = await s.terceros(actor, 3, 'proveedores', { accion: 'quitar', ids: [1] });
    expect(repo.productosSoloDe).toHaveBeenCalledWith('TX', 3, [1], [9]);
    expect(productos.quitarPaso4).toHaveBeenCalledWith('TX', 3, [50]);
    expect(productos.auditar).toHaveBeenCalledWith('TX', 3, 7, '2026-12-02 10:00:00', [
      [50, 'Retirado', 'Proveedor retirado', null, null],
    ]);
    expect(repo.quitar).toHaveBeenCalledWith('TX', 3, 'proveedores', [1]);
    expect(r).toEqual({ cambios: 1, productosRetirados: 1 });
    // Tipo 4: aviso a los POS, como integros.
    expect(estado.avisarGuardada).toHaveBeenCalledWith(3, 'modify');
  });

  it('ids o búsqueda, no los dos', async () => {
    const { s } = crear({ status: 1, tipo: 1, clientes: 3, proveedores: 3 });
    expect(
      await error(s.terceros(actor, 3, 'clientes', { accion: 'agregar', ids: [1], busqueda: 'a' })),
    ).toBeInstanceOf(BadRequestException);
  });
});
