import type { UsuarioAutenticado } from '@erp/domain/auth';
import { HorariosUsuarioService } from './horarios-usuario.service.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'admin', nombre: 'A', admin: true, entity: 1 };
const CAJERO: UsuarioAutenticado = { id: 7, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

const base = {
  id: 7,
  login: 'cajero',
  nombre: 'Ana Cajera',
  admin: false,
  conHorario: true,
  activo: true,
  idPerfil: null as number | null,
  perfil: '',
  franjasPropias: 2,
};

function crear(usuario: Partial<typeof base> | null = {}, cfg: Record<string, string> = {}) {
  const u = usuario === null ? null : { ...base, ...usuario };
  const repo = {
    usuarios: vi.fn().mockResolvedValue(u ? [u] : []),
    usuario: vi.fn().mockResolvedValue(u),
    bloquearUsuario: vi.fn(),
    franjasPropias: vi.fn().mockResolvedValue([
      { id: 1, dia: 4, inicio: '14:00', fin: '18:00' },
      { id: 2, dia: 4, inicio: '08:00', fin: '12:00' },
    ]),
    franjasPerfil: vi.fn().mockResolvedValue([{ dia: 4, inicio: '00:00', fin: '24:00' }]),
    fijarHorario: vi.fn(),
    quitarHorario: vi.fn(),
    quitarDiasPropios: vi.fn().mockResolvedValue(1),
    crearFranjasPropias: vi.fn(),
  };
  const perfiles = {
    perfiles: vi.fn().mockResolvedValue([{ id: 3, nombre: 'Administrativo' }]),
    perfil: vi
      .fn()
      .mockImplementation((id: number) =>
        Promise.resolve(id === 3 ? { id: 3, nombre: 'Administrativo' } : null),
      ),
  };
  const acceso = { instalado: vi.fn().mockResolvedValue(true) };
  const valores = new Map(Object.entries(cfg));
  const constantes = {
    valores: vi
      .fn()
      .mockImplementation((ks: string[]) =>
        Promise.resolve(new Map(ks.filter((k) => valores.has(k)).map((k) => [k, valores.get(k)!]))),
      ),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => new Date(2026, 11, 10, 9, 30, 0) };
  return {
    s: new HorariosUsuarioService(
      repo as never,
      perfiles as never,
      acceso as never,
      constantes as never,
      transacciones as never,
      reloj,
    ),
    repo,
  };
}

describe('horarios de usuarios', () => {
  it('solo el administrador configura', async () => {
    await expect(crear().s.listar(CAJERO)).rejects.toMatchObject(e('Solo el administrador'));
  });

  it('lista con el modo de cada usuario', async () => {
    const r = await crear({ idPerfil: 3, perfil: 'Administrativo' }).s.listar(ADMIN);
    expect(r.usuarios[0].modo).toBe('perfil');
    expect((await crear({ conHorario: false }).s.listar(ADMIN)).usuarios[0].modo).toBe('sin');
    expect((await crear({ activo: false }).s.listar(ADMIN)).usuarios[0].modo).toBe('inactivo');
    expect((await crear({ admin: true }).s.listar(ADMIN)).usuarios[0].modo).toBe('admin');
  });

  it('detalle: semana propia ordenada y estado ahora en hora local', async () => {
    const d = await crear().s.detalle(ADMIN, 7);
    expect(d.semana.find((x) => x.dia === 4)!.franjas).toEqual([
      { inicio: '08:00', fin: '12:00' },
      { inicio: '14:00', fin: '18:00' },
    ]);
    expect(d.ahora).toEqual({ dentro: true, termina: '2026-12-10 12:00', proxima: null });
    await expect(crear(null).s.detalle(ADMIN, 9)).rejects.toMatchObject(e('no existe'));
  });

  it('asigna perfil, propio o ninguno', async () => {
    const { s, repo } = crear({ conHorario: false });
    expect((await s.asignar(ADMIN, 7, { modo: 'perfil', idPerfil: 3 })).mensaje).toBe(
      'Ana Cajera usa el perfil «Administrativo».',
    );
    expect(repo.fijarHorario).toHaveBeenCalledWith({}, 7, {
      idPerfil: 3,
      activo: true,
      ahora: '2026-12-10 09:30:00',
    });
    await expect(s.asignar(ADMIN, 7, { modo: 'perfil', idPerfil: 99 })).rejects.toMatchObject(
      e('Elija un perfil'),
    );
    await s.asignar(ADMIN, 7, { modo: 'sin' });
    expect(repo.quitarHorario).toHaveBeenCalledWith({}, 7);
  });

  it('apagar exige tener horario y lo conserva', async () => {
    await expect(
      crear({ conHorario: false }).s.activar(ADMIN, 7, { activo: false }),
    ).rejects.toMatchObject(e('Primero asígnele'));
    const { s, repo } = crear({ idPerfil: 3 });
    await s.activar(ADMIN, 7, { activo: false });
    expect(repo.fijarHorario).toHaveBeenCalledWith(
      {},
      7,
      expect.objectContaining({ idPerfil: 3, activo: false }),
    );
  });

  it('corrige el ERP clásico: no guarda franjas propias a quien usa un perfil', async () => {
    const cuerpo = { dias: [1], franjas: [{ inicio: '08:00', fin: '12:00' }] };
    const conPerfil = crear({ idPerfil: 3, perfil: 'Administrativo' });
    await expect(conPerfil.s.guardarDias(ADMIN, 7, cuerpo)).rejects.toMatchObject(
      e('Cámbielo a horario propio'),
    );
    expect(conPerfil.repo.crearFranjasPropias).not.toHaveBeenCalled();
    const sin = crear({ conHorario: false });
    expect((await sin.s.guardarDias(ADMIN, 7, cuerpo)).mensaje).toBe(
      'Lunes: 08:00–12:00 guardado.',
    );
    expect(sin.repo.quitarDiasPropios).toHaveBeenCalledWith({}, 7, [1]);
    expect(sin.repo.fijarHorario).toHaveBeenCalledWith(
      {},
      7,
      expect.objectContaining({ idPerfil: null, activo: true }),
    );
  });

  it('mi horario: cualquier usuario ve el suyo', async () => {
    const r = await crear(
      { idPerfil: 3, perfil: '24 h' },
      { IAC_SCHEDULE_ENABLED: '1' },
    ).s.miHorario(CAJERO);
    expect(r).toMatchObject({
      instalado: true,
      controlActivo: true,
      modo: 'perfil',
      perfil: '24 h',
    });
    expect(r.ahora?.dentro).toBe(true);
    const sin = await crear({ conHorario: false }).s.miHorario(CAJERO);
    expect(sin).toMatchObject({ controlActivo: false, modo: 'sin', ahora: null });
  });
});
