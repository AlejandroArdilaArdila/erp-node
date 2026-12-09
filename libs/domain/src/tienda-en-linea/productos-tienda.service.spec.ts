import { describe, expect, it, vi } from 'vitest';
import {
  estadoSincronizacion,
  ProductosTiendaService,
  sitioTienda,
  ultimaEjecucion,
} from './productos-tienda.service.js';

const crear = (existentes = 2) => {
  const repo = {
    existentes: vi.fn().mockResolvedValue(existentes),
    marcarPendientes: vi.fn(),
    excluir: vi.fn(),
    marcarTodos: vi.fn().mockResolvedValue(7),
    constantes: vi.fn(),
    resumen: vi.fn(),
  };
  const tx = { ejecutar: vi.fn((f: (tx: unknown) => unknown) => f('tx')) };
  return { repo, s: new ProductosTiendaService(repo as never, tx as never) };
};

describe('estado de la tienda', () => {
  it('activa solo habilitada, sin pausa, con URL y clave', () => {
    const c = new Map([
      ['INTEGROSECOMMERCE_HABILITADO', '1'],
      ['INTEGROSECOMMERCE_URL', 'https://t.co'],
      ['INTEGROSECOMMERCE_API_KEY', 'x'],
    ]);
    expect(estadoSincronizacion(c)).toBe('activa');
    expect(estadoSincronizacion(new Map([...c, ['INTEGROSECOMMERCE_PAUSADO', '1']]))).toBe('pausa');
    expect(estadoSincronizacion(new Map([...c, ['INTEGROSECOMMERCE_API_KEY', '']]))).toBe(
      'deshabilitada',
    );
  });
  it('sitio sin la ruta de la API', () => {
    expect(sitioTienda('https://tienda.co/api/integracion/v1/')).toBe('https://tienda.co');
    expect(sitioTienda('')).toBeNull();
  });
  it('última ejecución en hora local y JSON dañado como null', () => {
    const u = ultimaEjecucion('{"fecha":1796000000,"total":3,"creados":1,"errores":"2"}');
    expect(u?.total).toBe(3);
    expect(u?.errores).toBe(2);
    expect(u?.fecha).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(ultimaEjecucion('{x')).toBeNull();
  });
});

describe('acciones', () => {
  it('marca en orden y sin repetidos', async () => {
    const { repo, s } = crear(2);
    expect(await s.marcarPendientes(1, { ids: [9, 3, 9] })).toEqual({ productos: 2 });
    expect(repo.marcarPendientes).toHaveBeenCalledWith('tx', 1, [3, 9]);
  });
  it('404 si algún producto no existe y 400 sin productos', async () => {
    await expect(crear(1).s.excluir(1, { ids: [3, 9], excluir: true })).rejects.toMatchObject({
      status: 404,
    });
    await expect(crear().s.marcarPendientes(1, { ids: [] })).rejects.toMatchObject({
      status: 400,
    });
    await expect(crear().s.excluir(1, { ids: [3] })).rejects.toMatchObject({ status: 400 });
  });
  it('encolar todos devuelve los productos marcados', async () => {
    expect(await crear().s.encolarTodos(1)).toEqual({ productos: 7 });
  });
});
