import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ControlHorarioService } from './control-horario.service.js';
import type { FranjaAcceso } from './horario-acceso.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'admin', nombre: 'A', admin: true, entity: 1 };
const CAJERO: UsuarioAutenticado = { id: 7, login: 'cajero', nombre: 'C', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });

// Jueves 10 de diciembre de 2026 (day_of_week 4), 08:30 hora local.
const JUEVES = new Date(2026, 11, 10, 8, 30, 0);
const LV_8_A_1730: FranjaAcceso[] = [1, 2, 3, 4, 5].map((dia) => ({
  dia,
  inicio: '08:00',
  fin: '17:30',
}));

function crear(
  cfg: Record<string, string> = {},
  o: {
    fila?: { activo: boolean; idPerfil: number | null } | null;
    franjas?: FranjaAcceso[];
    sinHorario?: number;
    perfil24h?: boolean;
    ahora?: Date;
  } = {},
) {
  const valores = new Map(Object.entries(cfg));
  const horarios = {
    horarioDe: vi.fn().mockResolvedValue(o.fila === undefined ? null : o.fila),
    franjasPerfil: vi.fn().mockResolvedValue(o.franjas ?? LV_8_A_1730),
    franjasPropias: vi.fn().mockResolvedValue(o.franjas ?? LV_8_A_1730),
    contarSinHorario: vi.fn().mockResolvedValue(o.sinHorario ?? 0),
    contarFueraDePerfil: vi.fn().mockResolvedValue(4),
    aplicarPerfilATodos: vi.fn().mockResolvedValue(3),
    bloquearUsuario: vi.fn(),
    fijarHorario: vi.fn(),
  };
  const perfiles = {
    perfil: vi
      .fn()
      .mockImplementation((id: number) =>
        Promise.resolve(o.perfil24h === false ? null : { id, nombre: 'Acceso 24 horas' }),
      ),
    nombreUsado: vi.fn().mockResolvedValue(false),
    crear: vi.fn().mockResolvedValue(31),
    crearFranjas: vi.fn(),
  };
  const acceso = { instalado: vi.fn().mockResolvedValue(true) };
  const constantes = {
    valores: vi
      .fn()
      .mockImplementation((ks: string[]) =>
        Promise.resolve(new Map(ks.filter((k) => valores.has(k)).map((k) => [k, valores.get(k)!]))),
      ),
    guardar: vi.fn(),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const reloj = { ahora: () => o.ahora ?? JUEVES };
  return {
    s: new ControlHorarioService(
      horarios as never,
      perfiles as never,
      acceso as never,
      constantes as never,
      transacciones as never,
      reloj,
    ),
    horarios,
    perfiles,
    constantes,
  };
}

const guardadas = (c: { guardar: { mock: { calls: unknown[][] } } }) =>
  c.guardar.mock.calls.map((x) => [x[1], x[2]]);

describe('control por horario: configuración', () => {
  it('solo el administrador la ve y la cambia', async () => {
    const { s } = crear();
    await expect(s.leer(CAJERO)).rejects.toMatchObject(e('Solo el administrador'));
    await expect(
      s.guardar(CAJERO, { activo: true, avisoMinutos: 10, nuevos24h: true }),
    ).rejects.toMatchObject(e('Solo el administrador'));
  });

  it('por defecto está apagado y avisa 10 minutos antes', async () => {
    expect(await crear().s.leer(ADMIN)).toMatchObject({
      instalado: true,
      activo: false,
      avisoMinutos: 10,
      nuevos24h: false,
    });
  });

  it('no deja encenderlo con usuarios sin horario (corrige el ERP clásico)', async () => {
    const { s, constantes } = crear({}, { sinHorario: 2 });
    await expect(
      s.guardar(ADMIN, { activo: true, avisoMinutos: 10, nuevos24h: false }),
    ).rejects.toMatchObject(e('2 usuarios no tienen horario'));
    expect(constantes.guardar).not.toHaveBeenCalled();
  });

  it('con «Acceso 24 horas» para los demás sí lo enciende y crea el perfil', async () => {
    const { s, constantes, perfiles } = crear({}, { sinHorario: 2, perfil24h: false });
    const r = await s.guardar(ADMIN, { activo: true, avisoMinutos: 15, nuevos24h: true });
    expect(r.mensaje).toContain('15 minutos');
    expect(perfiles.crearFranjas).toHaveBeenCalledWith({}, 31, {
      dias: [0, 1, 2, 3, 4, 5, 6],
      inicio: '00:00',
      fin: '24:00',
      marcaciones: [],
    });
    expect(guardadas(constantes)).toEqual([
      ['IAC_PERFIL_24H_ID', '31'],
      ['IAC_SCHEDULE_ENABLED', '1'],
      ['IAC_WARN_MINUTES', '15'],
      ['IAC_NUEVOS_USUARIOS_24H', '1'],
      ['IAC_TODOS_USUARIOS_24H', '0'],
    ]);
  });

  it('el aviso va de 1 a 60 minutos', async () => {
    await expect(
      crear().s.guardar(ADMIN, { activo: false, avisoMinutos: 90, nuevos24h: false }),
    ).rejects.toMatchObject(e('de 1 a 60'));
  });

  it('pasar a todos a 24 horas reutiliza el perfil guardado', async () => {
    const { s, horarios, perfiles } = crear({ IAC_PERFIL_24H_ID: '12' });
    expect((await s.pasarTodosA24h(ADMIN)).mensaje).toContain('quedaron');
    expect(perfiles.crear).not.toHaveBeenCalled();
    expect(horarios.aplicarPerfilATodos).toHaveBeenCalledWith({}, 1, 12, '2026-12-10 08:30:00');
  });
});

describe('control por horario: revisión', () => {
  const ON = { IAC_SCHEDULE_ENABLED: '1' };
  const cajero = { id: 7, admin: false };

  it('apagado, o administrador, no restringe', async () => {
    expect(await crear().s.revisar(cajero, true)).toEqual({
      ok: true,
      vence: null,
      controlado: false,
    });
    expect(await crear(ON).s.revisar({ id: 1, admin: true }, true)).toMatchObject({
      ok: true,
      controlado: false,
    });
  });

  it('dentro de la franja entra y la sesión vence al terminarla (hora local)', async () => {
    const r = await crear(ON, { fila: { activo: true, idPerfil: 5 } }).s.revisar(cajero, true);
    expect(r).toEqual({ ok: true, vence: new Date(2026, 11, 10, 17, 30, 0), controlado: true });
  });

  it('fuera de la franja no entra y dice el próximo acceso', async () => {
    const { s } = crear(ON, {
      fila: { activo: true, idPerfil: null },
      ahora: new Date(2026, 11, 10, 7, 0, 0),
    });
    expect(await s.revisar(cajero, true)).toEqual({
      ok: false,
      motivo: 'SCHEDULE_BLOCKED',
      error: 'Estás fuera de tu horario de acceso. Próximo acceso: hoy de 08:00 a 17:30.',
    });
  });

  it('durante la sesión, al pasar la hora, la cierra con SESSION_EXPIRED', async () => {
    const { s } = crear(ON, {
      fila: { activo: true, idPerfil: 5 },
      ahora: new Date(2026, 11, 10, 17, 31, 0),
    });
    expect(await s.revisar(cajero, false)).toMatchObject({
      ok: false,
      motivo: 'SESSION_EXPIRED',
      error: expect.stringContaining('Terminó tu horario') as string,
    });
  });

  it('horario apagado no restringe (corrige el ERP clásico, que lo bloqueaba)', async () => {
    const r = await crear(ON, { fila: { activo: false, idPerfil: 5 } }).s.revisar(cajero, true);
    expect(r).toEqual({ ok: true, vence: null, controlado: true });
  });

  it('sin horario no entra', async () => {
    expect(await crear(ON).s.revisar(cajero, true)).toMatchObject({
      ok: false,
      error: expect.stringContaining('No tienes un horario') as string,
    });
  });

  it('sin horario y con «Acceso 24 horas» para los demás, se le asigna al entrar', async () => {
    const { s, horarios } = crear(
      { ...ON, IAC_NUEVOS_USUARIOS_24H: '1', IAC_PERFIL_24H_ID: '12' },
      { franjas: [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, inicio: '00:00', fin: '24:00' })) },
    );
    const r = await s.revisar(cajero, true);
    expect(r).toMatchObject({ ok: true, controlado: true });
    expect(horarios.fijarHorario).toHaveBeenCalledWith({}, 7, {
      idPerfil: 12,
      activo: true,
      ahora: '2026-12-10 08:30:00',
    });
  });

  it('si su único día ya pasó, el próximo acceso es el de la otra semana', async () => {
    const { s } = crear(ON, {
      fila: { activo: true, idPerfil: null },
      franjas: [{ dia: 4, inicio: '06:00', fin: '08:00' }],
    });
    expect(await s.revisar(cajero, true)).toMatchObject({
      ok: false,
      error:
        'Estás fuera de tu horario de acceso. Próximo acceso: el próximo jueves de 06:00 a 08:00.',
    });
  });
});
