import { describe, expect, it, vi } from 'vitest';
import { AvisosDotacion } from './avisos-dotacion.js';
import type { ConfigDotacion } from './dotacion-config.reglas.js';

function crear(falla = false) {
  const repo = {
    ejecutorLectura: () => ({}),
    correoUsuario: vi.fn(async (_e: unknown, u: number) => (u === 9 ? '' : `u${u}@empresa.co`)),
    conPermisoEntregar: vi.fn(async () => [3, 9]),
  };
  const notificaciones = { avisarUnaVez: vi.fn(async () => 2) };
  const correo = {
    encolar: vi.fn(async () => {
      if (falla) throw new Error('Sin cuenta');
      return { id: 1, remitente: 'nomina@empresa.co', mensaje: 'En cola' };
    }),
  };
  const avisos = new AvisosDotacion(repo as never, notificaciones as never, correo as never, {
    ahora: () => new Date('2026-12-11T10:00:00'),
  });
  return { avisos, correo, notificaciones };
}
const config = (canal: string) =>
  ({
    avisos: { entregadores: [], aviso_entregadores: canal, aviso_empleado: canal },
  }) as never as ConfigDotacion;

describe('AvisosDotacion', () => {
  it('por correo: a la cola de nómina, sin usuario, solo a quien tiene correo', async () => {
    const t = crear();
    await t.avisos.periodoAbierto(
      config('email'),
      1,
      { rowid: 4, label: 'Dic', fecha_limite: '2026-12-20' },
      5,
    );
    expect(t.correo.encolar).toHaveBeenCalledTimes(1);
    expect(t.correo.encolar).toHaveBeenCalledWith(
      expect.objectContaining({
        entidad: 1,
        idUsuario: null,
        tipo: 'nomina',
        para: ['u3@empresa.co'],
      }),
    );
    expect(t.notificaciones.avisarUnaVez).not.toHaveBeenCalled();
  });

  it('si no se puede encolar no hace fallar la operación', async () => {
    const t = crear(true);
    await expect(
      t.avisos.periodoAbierto(
        config('app,email'),
        1,
        { rowid: 4, label: 'Dic', fecha_limite: '2026-12-20' },
        5,
      ),
    ).resolves.toBeUndefined();
    expect(t.notificaciones.avisarUnaVez).toHaveBeenCalledTimes(1);
  });
});
