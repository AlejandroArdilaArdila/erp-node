import { EgresosListadoService } from './egresos-listado.service.js';

describe('EgresosListadoService', () => {
  it('valida la consulta de la grilla antes de ir al repositorio', async () => {
    const repo = {
      consultar: vi.fn().mockResolvedValue({ filas: [], total: 0, valorTotal: '0.00' }),
    };
    const s = new EgresosListadoService(repo as never, {} as never);
    await s.consultar({
      desde: 0,
      cantidad: 50,
      orden: { campo: 'valor', descendente: true },
      filtros: [],
    });
    expect(repo.consultar).toHaveBeenCalledWith(
      expect.objectContaining({
        desde: 0,
        cantidad: 50,
        orden: { campo: 'valor', descendente: true },
      }),
    );
    await expect(
      s.consultar({
        desde: 0,
        cantidad: 50,
        orden: { campo: 'DROP', descendente: true },
        filtros: [],
      }),
    ).rejects.toThrow();
  });

  it('ficha con el bloqueo por origen; 404 si no existe', async () => {
    const repo = {
      ficha: vi.fn().mockResolvedValueOnce({ id: 5, ref: 'CE1' }).mockResolvedValueOnce(null),
    };
    const libres = { origenDe: vi.fn().mockResolvedValue('Lo generó Nómina.') };
    const s = new EgresosListadoService(repo as never, libres as never);
    expect(await s.ficha(5)).toMatchObject({ id: 5, bloqueo: 'Lo generó Nómina.' });
    await expect(s.ficha(6)).rejects.toMatchObject({
      response: { error: 'El comprobante de egreso no existe.' },
    });
  });

  it('resumen: mismos filtros que el listado; columna desconocida rechazada', async () => {
    const repo = { resumen: vi.fn().mockResolvedValue({ egresos: 0 }) };
    const s = new EgresosListadoService(repo as never, {} as never);
    await s.resumen({ filtros: [{ campo: 'estado', operador: 'igual', valores: ['10'] }] });
    const [consulta] = repo.resumen.mock.calls[0] as [{ filtros: unknown[] }];
    expect(consulta.filtros).toHaveLength(1);
    await expect(
      s.resumen({ filtros: [{ campo: 'x; DROP', operador: 'igual', valores: ['1'] }] }),
    ).rejects.toThrow();
  });
});
