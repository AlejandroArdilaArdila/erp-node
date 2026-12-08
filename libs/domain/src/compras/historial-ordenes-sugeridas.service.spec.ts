import { HistorialOrdenesSugeridasService } from './historial-ordenes-sugeridas.service.js';

function crear() {
  const repositorio = { consultar: vi.fn(async () => ({ filas: [], total: 0 })) };
  const alcance = {
    alcance: vi.fn(async () => ({ entidad: 1, comercial: 7, almacenes: [3] })),
  };
  return {
    servicio: new HistorialOrdenesSugeridasService(repositorio as never, alcance as never),
    repositorio,
    alcance,
  };
}
const actor = { id: 7, login: 'u', nombre: 'U', admin: false, entity: 1 } as never;
const tiene = () => false;

describe('HistorialOrdenesSugeridasService', () => {
  it('consulta con el alcance del usuario (empresa, comercial y almacenes)', async () => {
    const { servicio, repositorio, alcance } = crear();
    await servicio.consultar(
      actor,
      { cantidad: 20, filtros: [{ campo: 'estado', operador: 'igual', valores: ['pedida'] }] },
      tiene,
    );
    expect(alcance.alcance).toHaveBeenCalledWith(actor, tiene);
    expect(repositorio.consultar).toHaveBeenCalledWith(expect.objectContaining({ cantidad: 20 }), {
      entidad: 1,
      comercial: 7,
      almacenes: [3],
    });
  });

  it('campo, periodo o estado que no existen → 400', async () => {
    const { servicio } = crear();
    for (const filtros of [
      [{ campo: 'fk_user', operador: 'igual', valores: ['1'] }],
      [{ campo: 'periodo', operador: 'igual', valores: ['anual'] }],
    ]) {
      await expect(servicio.consultar(actor, { filtros }, tiene)).rejects.toMatchObject({
        status: 400,
      });
    }
  });
});
