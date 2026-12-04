import { createHash } from 'node:crypto';
import { Reloj } from '@erp/shared';
import { NotificacionesService } from './notificaciones.service.js';

const aviso = {
  titulo: 'Cierre contable hecho',
  mensaje: 'Se cerró la contabilidad de noviembre de 2026.',
  url: '/custom/integros/src/configuracion/bloqueos_conf.php',
  icono: 'fa-lock',
  color: '#3bbfa8',
};

describe('NotificacionesService', () => {
  it('avisa una sola vez por clave y usuario (md5 "clave|usuario", como integros)', async () => {
    const ya = createHash('md5').update('bloqueo_auto_hecho|2026-11-01|4').digest('hex');
    const repo = {
      existe: vi.fn(async (_u: number, hash: string) => hash === ya),
      insertar: vi.fn().mockResolvedValue(77),
    };
    const canal = {
      emitirAUsuario: vi.fn(() => {
        throw new Error('sin socket');
      }),
    };
    const reloj = new Reloj();
    vi.spyOn(reloj, 'ahora').mockReturnValue(new Date(2026, 11, 8, 6, 30, 5));
    const s = new NotificacionesService(repo as never, canal as never, reloj);
    expect(await s.avisarUnaVez([1, 4], aviso, 'bloqueo_auto_hecho|2026-11-01')).toBe(1);
    expect(repo.insertar).toHaveBeenCalledTimes(1);
    expect(repo.insertar).toHaveBeenCalledWith({
      entidad: 1,
      idUsuario: 1,
      ...aviso,
      hash: createHash('md5').update('bloqueo_auto_hecho|2026-11-01|1').digest('hex'),
      fecha: '2026-12-08 06:30:05',
    });
    // El socket falló, pero el aviso quedó en la bandeja
    expect(canal.emitirAUsuario).toHaveBeenCalledWith(1, 'NotificacionIntegros', {
      rowid: 77,
      ...aviso,
    });
  });

  it('trunca el título a 250 caracteres con "…"', async () => {
    const repo = {
      existe: vi.fn().mockResolvedValue(false),
      insertar: vi.fn().mockResolvedValue(1),
    };
    const s = new NotificacionesService(
      repo as never,
      { emitirAUsuario: vi.fn() } as never,
      new Reloj(),
    );
    await s.avisarUnaVez([1], { ...aviso, titulo: 'x'.repeat(260) }, 'k');
    expect((repo.insertar.mock.calls[0]?.[0] as { titulo: string }).titulo).toBe(
      `${'x'.repeat(250)}…`,
    );
  });
});
