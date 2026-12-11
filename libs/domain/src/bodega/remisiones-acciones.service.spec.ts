import type { UsuarioAutenticado } from '@erp/domain/auth';
import { RemisionesAccionesService } from './remisiones-acciones.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const con =
  (...claves: string[]) =>
  (p: string) =>
    claves.some((c) => p === `integrosewm.integrosewm.${c}`);

const BORRADOR = {
  id: 5,
  ref: '(PROV5)',
  idTercero: 2,
  fkStatut: 0,
  idFactura: null,
  lineas: 2,
};

function crear(r: Partial<typeof BORRADOR> | null = {}, cfg: Record<string, string> = {}) {
  const tx = {};
  const repo = {
    paraCambiar: vi.fn().mockResolvedValue(r === null ? null : { ...BORRADOR, ...r }),
    refs: vi.fn().mockResolvedValue(['RM2612-0001', 'RM2612-0007']),
    validar: vi.fn().mockResolvedValue(true),
    eliminar: vi.fn().mockResolvedValue(true),
  };
  const terceros = { marcarComoCliente: vi.fn().mockResolvedValue(undefined) };
  const transacciones = {
    ejecutar: (f: (t: unknown) => unknown) => f(tx),
    ejecutarConBloqueo: (_n: string, f: (t: unknown) => unknown) => f(tx),
  };
  const s = new RemisionesAccionesService(
    repo as never,
    terceros as never,
    {
      valores: vi
        .fn()
        .mockResolvedValue(
          new Map(
            Object.entries({ INTEGROSEWM_REMISIONES_SALIDA_MASCARA: 'RM{yy}{mm}-{0000}', ...cfg }),
          ),
        ),
    } as never,
    transacciones as never,
    // 10 de diciembre a las 21:00 en Colombia (en UTC ya es 11).
    { ahora: () => new Date(2026, 11, 10, 21, 0, 0) },
  );
  return { s, repo, terceros, tx };
}

describe('acciones de la remisión', () => {
  it('exige «Crear remisiones» del tipo', async () => {
    const { s } = crear();
    await expect(
      s.validar(USUARIO, con('ver_remisiones_salida'), 'salida', 5),
    ).rejects.toMatchObject(e('No tiene permiso'));
    await expect(
      s.eliminar(USUARIO, con('create_remisiones_salida'), 'entrada', 5),
    ).rejects.toMatchObject(e('remisiones de entrada'));
  });

  it('valida el borrador con el siguiente número y marca al cliente', async () => {
    const { s, repo, terceros, tx } = crear();
    const r = await s.validar(USUARIO, con('create_remisiones_salida'), 'salida', 5);
    expect(r.ref).toBe('RM2612-0008');
    expect(repo.refs).toHaveBeenCalledWith(tx, 'salida', 1, 'RM____-%');
    expect(repo.validar).toHaveBeenCalledWith(tx, 'salida', 5, 'RM2612-0008', 7, '2026-12-10');
    expect(terceros.marcarComoCliente).toHaveBeenCalledWith(tx, 2, true);
  });

  it('la de entrada no marca al proveedor como cliente (corrige integros)', async () => {
    const { s, terceros } = crear(
      {},
      { INTEGROSEWM_REMISIONES_ENTRADA_MASCARA: 'RME{yy}{mm}-{0000}' },
    );
    await s.validar(USUARIO, con('create_remisiones_entrada'), 'entrada', 5);
    expect(terceros.marcarComoCliente).not.toHaveBeenCalled();
  });

  it('rechaza sin líneas, ya validada, sin máscara y la que no existe', async () => {
    const t = con('create_remisiones_salida', 'create_remisiones_entrada');
    await expect(crear({ lineas: 0 }).s.validar(USUARIO, t, 'salida', 5)).rejects.toMatchObject(
      e('al menos una línea'),
    );
    await expect(
      crear({ fkStatut: 1, ref: 'RM2612-0001' }).s.validar(USUARIO, t, 'salida', 5),
    ).rejects.toMatchObject(e('ya está validada'));
    await expect(crear().s.validar(USUARIO, t, 'entrada', 5)).rejects.toMatchObject(
      e('INTEGROSEWM_REMISIONES_ENTRADA_MASCARA'),
    );
    await expect(crear(null).s.validar(USUARIO, t, 'salida', 5)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('conserva el número de un borrador que ya lo tenía', async () => {
    const { s, repo } = crear({ ref: 'RM2612-0003' });
    const r = await s.validar(USUARIO, con('create_remisiones_salida'), 'salida', 5);
    expect(r.ref).toBe('RM2612-0003');
    expect(repo.refs).not.toHaveBeenCalled();
  });

  it('elimina solo el borrador', async () => {
    const t = con('create_remisiones_salida');
    const ok = crear();
    await expect(ok.s.eliminar(USUARIO, t, 'salida', 5)).resolves.toMatchObject({
      mensaje: expect.stringContaining('eliminada') as string,
    });
    const validada = crear({ fkStatut: 1, ref: 'RM2612-0001' });
    await expect(validada.s.eliminar(USUARIO, t, 'salida', 5)).rejects.toMatchObject(
      e('Solo se elimina una remisión en borrador'),
    );
    expect(validada.repo.eliminar).not.toHaveBeenCalled();
  });
});
