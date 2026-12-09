import { describe, expect, it, vi } from 'vitest';
import { marcaStockTienda, marcarStockTienda, sqlStockPendienteTienda } from './stock-tienda.js';

const activo = [
  { name: 'MAIN_MODULE_INTEGROSECOMMERCE', value: '1' },
  { name: 'INTEGROSECOMMERCE_CAMPOS', value: 'nombre, precio,stock ,imagenes' },
];

describe('marcaStockTienda', () => {
  it('marca solo con el módulo activo y el stock entre los campos', () => {
    expect(marcaStockTienda(activo)).toBe(true);
    expect(marcaStockTienda([activo[1]])).toBe(false);
    expect(marcaStockTienda([{ ...activo[0], value: '0' }, activo[1]])).toBe(false);
    expect(
      marcaStockTienda([activo[0], { name: 'INTEGROSECOMMERCE_CAMPOS', value: 'nombre,stocks' }]),
    ).toBe(false);
  });
});

describe('sqlStockPendienteTienda', () => {
  it('deduplica, ordena y descarta ids inválidos', () => {
    const texto = sqlStockPendienteTienda('llx_', [9, 3, 9, 0, -1, 2.5]);
    expect(texto).toContain('p.rowid IN (3, 9)');
    expect(texto).toContain('ON DUPLICATE KEY UPDATE stock_pending = 1');
    expect(texto).toContain('INSERT INTO llx_integrosecommerce_product');
  });
  it('null si no hay ids válidos', () => {
    expect(sqlStockPendienteTienda('llx_', [0])).toBeNull();
  });
  it('acepta una subconsulta', () => {
    expect(sqlStockPendienteTienda('llx_', { subconsulta: 'SELECT idProduct FROM t' })).toContain(
      'p.rowid IN (SELECT idProduct FROM t)',
    );
  });
});

describe('marcarStockTienda', () => {
  it('encola solo si corresponde y no consulta nada sin ids', async () => {
    const ej = { filas: vi.fn().mockResolvedValue(activo), ejecutar: vi.fn() };
    await marcarStockTienda(ej, 'llx_', [5]);
    expect(ej.ejecutar).toHaveBeenCalledOnce();
    const apagado = { filas: vi.fn().mockResolvedValue([]), ejecutar: vi.fn() };
    await marcarStockTienda(apagado, 'llx_', [5]);
    expect(apagado.ejecutar).not.toHaveBeenCalled();
    const vacio = { filas: vi.fn(), ejecutar: vi.fn() };
    await marcarStockTienda(vacio, 'llx_', []);
    expect(vacio.filas).not.toHaveBeenCalled();
  });
});
