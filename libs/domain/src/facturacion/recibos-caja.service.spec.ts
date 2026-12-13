import type { UsuarioAutenticado } from '@erp/domain/auth';
import { RecibosCajaService } from './recibos-caja.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

function crear(recibo: { ref: string; estado: number } | null) {
  const repo = {
    consultar: vi.fn().mockResolvedValue({ filas: [], total: 0, valorTotal: '0.00' }),
    ficha: vi.fn().mockResolvedValue(null),
    resumen: vi.fn().mockResolvedValue({ recibos: 0 }),
    clientes: vi.fn().mockResolvedValue([]),
    deFactura: vi.fn().mockResolvedValue([{ id: 3, aplicado: '100.00' }]),
    paraAnular: vi.fn().mockResolvedValue(recibo),
    marcarAnulado: vi.fn(),
    auditoria: vi.fn(),
  };
  const s = new RecibosCajaService(
    repo as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => new Date(2026, 11, 6, 10, 0, 0) },
  );
  return { s, repo };
}

describe('RecibosCajaService', () => {
  it('resumen: mismos filtros que el listado; columna desconocida rechazada', async () => {
    const { s, repo } = crear(null);
    await s.resumen({ filtros: [{ campo: 'estado', operador: 'igual', valores: ['10'] }] });
    const [consulta] = repo.resumen.mock.calls[0] as [{ filtros: unknown[] }];
    expect(consulta.filtros).toHaveLength(1);
    await expect(
      s.resumen({ filtros: [{ campo: 'x; DROP', operador: 'igual', valores: ['1'] }] }),
    ).rejects.toThrow();
  });

  it('consulta validada; columna desconocida: 400', async () => {
    const { s, repo } = crear(null);
    await s.consultar({ desde: 0, cantidad: 50, orden: null, filtros: [] });
    expect(repo.consultar).toHaveBeenCalled();
    await expect(
      s.consultar({
        desde: 0,
        cantidad: 50,
        orden: { campo: 'x;DROP', descendente: false },
        filtros: [],
      }),
    ).rejects.toMatchObject(error(/Consulta inválida/));
  });

  it('ficha inexistente: 404; clientes con menos de 2 letras no consulta', async () => {
    const { s, repo } = crear(null);
    await expect(s.ficha(9)).rejects.toMatchObject(error(/no existe/));
    expect(await s.clientes('a')).toEqual([]);
    expect(repo.clientes).not.toHaveBeenCalled();
  });

  it('recibos de una factura', async () => {
    const { s, repo } = crear(null);
    expect(await s.deFactura(41)).toEqual([{ id: 3, aplicado: '100.00' }]);
    expect(repo.deFactura).toHaveBeenCalledWith(41);
  });

  it('anular borrador: estado y auditoría', async () => {
    const { s, repo } = crear({ ref: '(PROV5)', estado: 0 });
    expect(await s.anularBorrador(USUARIO, 5)).toEqual({
      id: 5,
      ref: '(PROV5)',
      mensaje: 'Borrador anulado.',
    });
    expect(repo.marcarAnulado).toHaveBeenCalledWith('TX', 5, 7, '2026-12-06 10:00:00');
    expect(repo.auditoria.mock.calls[0]?.[1]).toMatchObject({
      idRecibo: 5,
      cambios: [{ campo: 'estado', antes: 'Borrador', despues: 'Anulado' }],
    });
  });

  it('validado, anulado o inexistente: no escribe', async () => {
    for (const [r, patron] of [
      [{ ref: 'RC1226-1', estado: 10 }, /integros/],
      [{ ref: 'RC1226-1', estado: 20 }, /ya está anulado/],
      [null, /no existe/],
    ] as const) {
      const { s, repo } = crear(r);
      await expect(s.anularBorrador(USUARIO, 5)).rejects.toMatchObject(error(patron));
      expect(repo.marcarAnulado).not.toHaveBeenCalled();
    }
  });
});
