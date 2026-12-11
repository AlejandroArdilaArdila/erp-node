import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ControlAccesoService } from './control-acceso.service.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'admin', nombre: 'A', admin: true, entity: 1 };
const CAJERO: UsuarioAutenticado = { id: 7, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

function crear(
  cfg: Record<string, string> = {},
  opciones: {
    instalado?: boolean;
    activas?: number;
    horario?:
      | { ok: true; vence: Date | null; controlado: boolean }
      | { ok: false; error: string; motivo: string };
  } = {},
) {
  const valores = new Map(Object.entries(cfg));
  const repo = {
    instalado: vi.fn().mockResolvedValue(opciones.instalado ?? true),
    ips: vi.fn().mockResolvedValue([
      {
        id: 3,
        ip: '190.25.10.0/24',
        etiqueta: 'Sede',
        activa: true,
        creada: null,
        creadaPor: '',
        modificada: null,
      },
      {
        id: 4,
        ip: '10.0.0.9',
        etiqueta: '',
        activa: false,
        creada: null,
        creadaPor: '',
        modificada: null,
      },
    ]),
    ip: vi
      .fn()
      .mockImplementation((id: number) =>
        Promise.resolve(id === 3 ? { id: 3, ip: '190.25.10.0/24', activa: true } : null),
      ),
    usuarios: vi.fn().mockResolvedValue([]),
    reglasActivas: vi.fn().mockResolvedValue(['190.25.10.0/24']),
    contarActivasBloqueando: vi.fn().mockResolvedValue(opciones.activas ?? 1),
    existeRegla: vi.fn().mockResolvedValue(false),
    crearIp: vi.fn().mockResolvedValue(11),
    editarIp: vi.fn(),
    eliminarIp: vi.fn(),
    usuarioExiste: vi.fn().mockResolvedValue(true),
    fijarCualquierIp: vi.fn(),
    tieneCualquierIp: vi.fn().mockResolvedValue(false),
    registrar: vi.fn(),
    registros: vi.fn().mockResolvedValue({ filas: [], total: 0, conteos: {} }),
    borrarRegistros: vi.fn().mockResolvedValue(3),
  };
  const constantes = {
    valores: vi
      .fn()
      .mockImplementation((ks: string[]) =>
        Promise.resolve(new Map(ks.filter((k) => valores.has(k)).map((k) => [k, valores.get(k)!]))),
      ),
    guardar: vi.fn(),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 11, 8, 30, 0) };
  const horario = {
    revisar: vi
      .fn()
      .mockResolvedValue(opciones.horario ?? { ok: true, vence: null, controlado: false }),
    aviso: vi.fn().mockResolvedValue({ activo: true, avisoMinutos: 10 }),
  };
  return {
    s: new ControlAccesoService(
      repo as never,
      constantes as never,
      transacciones as never,
      horario as never,
      reloj,
    ),
    horario,
    repo,
    constantes,
  };
}

describe('control de acceso: configuración', () => {
  it('solo el administrador la ve', async () => {
    await expect(crear().s.leer(CAJERO, null)).rejects.toMatchObject(e('Solo el administrador'));
  });

  it('sin el script avisa qué correr y no consulta las tablas', async () => {
    const { s, repo } = crear({}, { instalado: false });
    const r = await s.leer(ADMIN, '::ffff:190.25.10.4');
    expect(r).toMatchObject({
      instalado: false,
      activo: false,
      registrar: true,
      miIp: '190.25.10.4',
    });
    expect(r.script).toBe('sql/2026-12-11_control-acceso.sql');
    expect(repo.ips).not.toHaveBeenCalled();
  });

  it('dice si la IP de quien consulta está autorizada (solo cuentan las activas)', async () => {
    const { s } = crear({ IAC_ENABLED: '1', IAC_LOG_ATTEMPTS: '0' });
    expect(await s.leer(ADMIN, '190.25.10.4')).toMatchObject({
      activo: true,
      registrar: false,
      miIpAutorizada: true,
    });
    expect((await s.leer(ADMIN, '10.0.0.9')).miIpAutorizada).toBe(false);
  });

  it('no deja encender el control sin ninguna IP activa', async () => {
    const { s, constantes } = crear({}, { activas: 0 });
    await expect(
      s.guardar(ADMIN, { activo: true, registrar: true, mensaje: '' }),
    ).rejects.toMatchObject(e('al menos una IP autorizada'));
    expect(constantes.guardar).not.toHaveBeenCalled();
    await s.guardar(ADMIN, { activo: false, registrar: true, mensaje: '' });
    expect(constantes.guardar).toHaveBeenCalledWith({}, 'IAC_ENABLED', '0', 1);
  });

  it('guarda las tres constantes', async () => {
    const { s, constantes } = crear();
    const r = await s.guardar(ADMIN, {
      activo: true,
      registrar: false,
      mensaje: ' Fuera de la sede ',
    });
    expect(r.mensaje).toContain('encendido');
    expect((constantes.guardar.mock.calls as unknown[][]).map((c) => [c[1], c[2]])).toEqual([
      ['IAC_ENABLED', '1'],
      ['IAC_LOG_ATTEMPTS', '0'],
      ['IAC_BLOCK_MESSAGE', 'Fuera de la sede'],
    ]);
  });
});

describe('control de acceso: IPs', () => {
  it('autoriza una IP normalizada y rechaza las repetidas', async () => {
    const { s, repo } = crear();
    expect(await s.crearIp(ADMIN, { ip: ' 192.168.1.0 /24', etiqueta: 'Oficina' })).toEqual({
      id: 11,
      mensaje: '192.168.1.0/24 quedó autorizada.',
    });
    expect(repo.crearIp).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        regla: '192.168.1.0/24',
        etiqueta: 'Oficina',
        idUsuario: 1,
        ahora: '2026-12-11 08:30:00',
      }),
    );
    repo.existeRegla.mockResolvedValue(true);
    await expect(s.crearIp(ADMIN, { ip: '192.168.1.0/24' })).rejects.toMatchObject(
      e('ya está en la lista'),
    );
    await expect(s.crearIp(ADMIN, { ip: '1.2.3' })).rejects.toMatchObject(
      e('Dirección IP no válida'),
    );
  });

  it('con el control encendido no deja quitar ni desactivar la última IP activa', async () => {
    const { s, repo } = crear({ IAC_ENABLED: '1' }, { activas: 1 });
    await expect(s.eliminarIp(ADMIN, 3)).rejects.toMatchObject(e('única IP activa'));
    await expect(s.editarIp(ADMIN, 3, { etiqueta: 'x', activa: false })).rejects.toMatchObject(
      e('única IP activa'),
    );
    await s.editarIp(ADMIN, 3, { etiqueta: 'Sede 1', activa: true });
    expect(repo.editarIp).toHaveBeenCalledTimes(1);
    expect(repo.eliminarIp).not.toHaveBeenCalled();
  });

  it('con el control apagado sí se puede quitar', async () => {
    const { s, repo } = crear({}, { activas: 1 });
    expect((await s.eliminarIp(ADMIN, 3)).mensaje).toBe('190.25.10.0/24 se quitó de la lista.');
    expect(repo.eliminarIp).toHaveBeenCalledWith({}, 3);
    await expect(s.eliminarIp(ADMIN, 99)).rejects.toMatchObject(e('no existe'));
  });

  it('marca a cualquier usuario para entrar desde cualquier IP (corrige el ERP clásico)', async () => {
    const { s, repo } = crear();
    await s.cualquierIp(ADMIN, 7, { valor: true });
    expect(repo.fijarCualquierIp).toHaveBeenCalledWith(7, true);
    repo.usuarioExiste.mockResolvedValue(false);
    await expect(s.cualquierIp(ADMIN, 8, { valor: true })).rejects.toMatchObject(e('no existe'));
  });
});

describe('control de acceso: registro', () => {
  it('consulta un rango de días incluyendo el último', async () => {
    const { s, repo } = crear();
    const r = await s.registros(ADMIN, '2026-12-01', '2026-12-31');
    expect(repo.registros).toHaveBeenCalledWith('2026-12-01 00:00:00', '2027-01-01 00:00:00', 5000);
    expect(r.limite).toBe(5000);
    await expect(s.registros(ADMIN, '2026-12-10', '2026-12-01')).rejects.toMatchObject(
      e('anterior'),
    );
    await expect(s.registros(ADMIN, '2024-01-01', '2026-12-01')).rejects.toMatchObject(e('un año'));
    await expect(s.registros(ADMIN, 'ayer', '2026-12-01')).rejects.toMatchObject(
      e('Fecha no válida'),
    );
  });

  it('borra solo lo anterior a un día', async () => {
    const { s, repo } = crear();
    expect((await s.borrarRegistros(ADMIN, '2026-06-01')).mensaje).toContain('Se borraron 3');
    expect(repo.borrarRegistros).toHaveBeenCalledWith('2026-06-01 00:00:00');
  });
});

describe('control de acceso: al iniciar sesión', () => {
  const cajero = { id: 7, login: 'cajero', admin: false };

  it('apagado no revisa nada', async () => {
    const { s, repo } = crear();
    expect(await s.verificarInicio(cajero, '8.8.8.8', 'x')).toEqual({ ok: true, venceAntes: null });
    expect(repo.instalado).not.toHaveBeenCalled();
    expect(repo.registrar).not.toHaveBeenCalled();
  });

  it('desde una IP autorizada entra y queda registrado en hora local', async () => {
    const { s, repo } = crear({ IAC_ENABLED: '1' });
    expect(await s.verificarInicio(cajero, '::ffff:190.25.10.4', 'Firefox')).toEqual({
      ok: true,
      venceAntes: null,
    });
    expect(repo.registrar).toHaveBeenCalledWith({
      fecha: '2026-12-11 08:30:00',
      ip: '190.25.10.4',
      login: 'cajero',
      resultado: 'ALLOWED',
      motivo: null,
      navegador: 'Firefox',
    });
  });

  it('desde otra IP se bloquea con el mensaje configurado (corrige el ERP clásico)', async () => {
    const { s, repo } = crear({ IAC_ENABLED: '1', IAC_BLOCK_MESSAGE: 'Solo desde la sede.' });
    expect(await s.verificarInicio(cajero, '8.8.8.8', '')).toEqual({
      ok: false,
      error: 'Solo desde la sede.',
    });
    expect(repo.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ resultado: 'BLOCKED', motivo: 'IP_BLOCKED' }),
    );
  });

  it('sin mensaje configurado dice la IP', async () => {
    const { s } = crear({ IAC_ENABLED: '1', IAC_LOG_ATTEMPTS: '0' });
    expect(await s.verificarInicio(cajero, '8.8.8.8', '')).toEqual({
      ok: false,
      error: 'Tu dirección IP (8.8.8.8) no está autorizada para acceder.',
    });
  });

  it('el administrador y quien entra desde cualquier IP pasan (BYPASS)', async () => {
    const { s, repo } = crear({ IAC_ENABLED: '1' });
    expect(await s.verificarInicio({ ...cajero, admin: true }, '8.8.8.8', '')).toEqual({
      ok: true,
      venceAntes: null,
    });
    repo.tieneCualquierIp.mockResolvedValue(true);
    expect(await s.verificarInicio(cajero, '8.8.8.8', '')).toEqual({ ok: true, venceAntes: null });
    expect(
      repo.registrar.mock.calls.map((c: unknown[]) => (c[0] as { resultado: string }).resultado),
    ).toEqual(['BYPASS', 'BYPASS']);
  });

  it('si no se puede registrar, igual decide', async () => {
    const { s, repo } = crear({ IAC_ENABLED: '1' });
    repo.registrar.mockRejectedValue(new Error('sin permiso'));
    expect(await s.verificarInicio(cajero, '8.8.8.8', '')).toMatchObject({ ok: false });
  });

  it('encendido sin las tablas no deja a nadie por fuera', async () => {
    const { s } = crear({ IAC_ENABLED: '1' }, { instalado: false });
    expect(await s.verificarInicio(cajero, '8.8.8.8', '')).toEqual({ ok: true, venceAntes: null });
  });
});

describe('control de acceso: horario al entrar y durante la sesión', () => {
  const cajero = { id: 7, login: 'cajero', admin: false };
  const vence = new Date(2026, 11, 11, 17, 30, 0);

  it('con el control por IP apagado igual revisa el horario y lo registra', async () => {
    const { s, repo, horario } = crear({}, { horario: { ok: true, vence, controlado: true } });
    expect(await s.verificarInicio(cajero, '8.8.8.8', 'x')).toEqual({
      ok: true,
      venceAntes: vence,
    });
    expect(horario.revisar).toHaveBeenCalledWith(cajero, true);
    expect(repo.registrar).toHaveBeenCalledWith(expect.objectContaining({ resultado: 'ALLOWED' }));
  });

  it('fuera de horario no entra, aunque pueda entrar desde cualquier IP', async () => {
    const { s, repo } = crear(
      { IAC_ENABLED: '1' },
      { horario: { ok: false, error: 'Estás fuera de tu horario.', motivo: 'SCHEDULE_BLOCKED' } },
    );
    repo.tieneCualquierIp.mockResolvedValue(true);
    expect(await s.verificarInicio(cajero, '8.8.8.8', '')).toEqual({
      ok: false,
      error: 'Estás fuera de tu horario.',
    });
    expect(repo.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ resultado: 'BLOCKED', motivo: 'SCHEDULE_BLOCKED' }),
    );
  });

  it('la IP se revisa antes que el horario', async () => {
    const { s, horario } = crear({ IAC_ENABLED: '1' });
    expect(await s.verificarInicio(cajero, '8.8.8.8', '')).toMatchObject({ ok: false });
    expect(horario.revisar).not.toHaveBeenCalled();
  });

  it('la sesión abierta fuera de horario se cierra y queda FORCED_LOGOUT', async () => {
    const { s, repo } = crear(
      {},
      { horario: { ok: false, error: 'Terminó tu horario.', motivo: 'SESSION_EXPIRED' } },
    );
    expect(await s.revisarSesion(cajero, '190.25.10.4', '')).toEqual({
      ok: false,
      error: 'Terminó tu horario.',
    });
    expect(repo.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ resultado: 'FORCED_LOGOUT', motivo: 'SESSION_EXPIRED' }),
    );
  });

  it('dentro de horario dice cuándo vence y con cuántos minutos avisar', async () => {
    const { s, horario } = crear({}, { horario: { ok: true, vence, controlado: true } });
    expect(await s.revisarSesion(cajero, null, '')).toEqual({ ok: true, vence, avisoMinutos: 10 });
    expect(horario.revisar).toHaveBeenCalledWith(cajero, false);
  });
});
