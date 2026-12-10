import type { UsuarioAutenticado } from '@erp/domain/auth';
import { PedidosWebService } from './pedidos-web.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 2 };

function crear() {
  const repo = {
    consultar: vi.fn().mockResolvedValue({ filas: [], total: 0, sinIva: '0.00', conIva: '0.00' }),
    ficha: vi.fn().mockResolvedValue(null),
  };
  return { s: new PedidosWebService(repo as never), repo };
}

describe('PedidosWebService', () => {
  it('sin societe.client.voir solo ve los de sus terceros; con el permiso o admin, todos', async () => {
    const { s, repo } = crear();
    await s.consultar(USUARIO, { desde: 0, cantidad: 20 }, () => false);
    expect(repo.consultar.mock.calls[0]?.slice(1)).toEqual([2, 7]);
    await s.consultar(USUARIO, { desde: 0, cantidad: 20 }, (p) => p === 'societe.client.voir');
    expect(repo.consultar.mock.calls[1]?.slice(1)).toEqual([2, null]);
    await s.consultar({ ...USUARIO, admin: true }, {}, () => false);
    expect(repo.consultar.mock.calls[2]?.slice(1)).toEqual([2, null]);
  });

  it('filtro de un campo que no existe: rechazado', async () => {
    const { s } = crear();
    await expect(
      s.consultar(
        USUARIO,
        { filtros: [{ campo: 'c.rowid; DROP', operador: 'igual', valor: 1 }] },
        () => true,
      ),
    ).rejects.toThrow();
  });

  it('ficha que no existe o de otro comercial: 404', async () => {
    const { s, repo } = crear();
    await expect(s.ficha(USUARIO, 5, () => false)).rejects.toMatchObject({
      response: { error: 'El pedido no existe.' },
    });
    expect(repo.ficha).toHaveBeenCalledWith(5, 2, 7);
  });
});

describe('PedidosWebService · filtros del listado', () => {
  it('acepta estado anulado (-1) y facturado como lista', async () => {
    const repo = {
      consultar: vi.fn().mockResolvedValue({ filas: [], total: 0, sinIva: '0.00', conIva: '0.00' }),
      ficha: vi.fn(),
    };
    const s = new PedidosWebService(repo as never);
    await s.consultar(
      USUARIO,
      {
        filtros: [
          { campo: 'estado', operador: 'igual', valores: ['-1', '3'] },
          { campo: 'facturado', operador: 'igual', valores: ['1'] },
        ],
      },
      () => true,
    );
    expect(repo.consultar).toHaveBeenCalledTimes(1);
  });
});
