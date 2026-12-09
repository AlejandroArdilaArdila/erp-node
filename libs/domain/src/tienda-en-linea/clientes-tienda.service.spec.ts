import { describe, expect, it, vi } from 'vitest';
import { ClientesTiendaService, tipoCliente } from './clientes-tienda.service.js';

const crear = (existentes = 2) => {
  const repo = {
    existentes: vi.fn().mockResolvedValue(existentes),
    marcar: vi.fn().mockResolvedValue(4),
  };
  const tx = { ejecutar: vi.fn((f: (tx: unknown) => unknown) => f('tx')) };
  return { repo, s: new ClientesTiendaService(repo as never, tx as never) };
};

describe('clientes de la tienda', () => {
  it('solo terceros o contactos', () => {
    expect(tipoCliente('contact')).toBe('contact');
    expect(() => tipoCliente('product')).toThrow();
  });
  it('marca en orden, sin repetidos y solo existentes', async () => {
    const { repo, s } = crear(2);
    expect(await s.marcarPendientes('societe', 1, { ids: [40, 12, 40] })).toEqual({
      clientes: 2,
    });
    expect(repo.marcar).toHaveBeenCalledWith('tx', 'societe', 1, [12, 40]);
    await expect(crear(1).s.marcarPendientes('contact', 1, { ids: [1, 2] })).rejects.toMatchObject({
      status: 404,
    });
    await expect(crear().s.marcarPendientes('contact', 1, {})).rejects.toMatchObject({
      status: 400,
    });
  });
  it('encolar todos los marcados', async () => {
    const { repo, s } = crear();
    expect(await s.encolarTodos('contact', 1)).toEqual({ clientes: 4 });
    expect(repo.marcar).toHaveBeenCalledWith('tx', 'contact', 1, 'marcados');
  });
});
