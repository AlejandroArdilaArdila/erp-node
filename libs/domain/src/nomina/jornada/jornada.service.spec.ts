import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { AuditoriaUsuarioNominaService } from '../perfil/auditoria-usuario-nomina.service.js';
import type { Franja, JornadaRepositorio } from './jornada.repositorio.js';
import { JornadaService } from './jornada.service.js';

const actor = { id: 1, login: 'admin', admin: true, entity: 1 } as unknown as UsuarioAutenticado;

function crear(sobre: Record<string, unknown> = {}) {
  const franjas: Franja[] = [{ id: 4, dia: 1, inicio: '08:00', fin: '12:00' }];
  const repo = {
    ejecutorLectura: () => 'db',
    hayPerfilesHorario: vi.fn(async () => true),
    jornada: vi.fn(async () => ({
      id: 9,
      idUsuario: 3,
      idPerfilHorario: null,
      perfilHorario: null,
      activa: true,
    })),
    franjas: vi.fn(async () => franjas),
    franjasPerfil: vi.fn(async () => []),
    diasPerfil: vi.fn(async () => [1, 2]),
    perfilesHorario: vi.fn(async () => [{ id: 2, label: 'Oficina' }]),
    existePerfilHorario: vi.fn(async () => true),
    semana: vi.fn(async () => ({ semanaHabil: 2, diaDescanso: null })),
    existeUsuario: vi.fn(async () => true),
    asegurarJornada: vi.fn(async () => 9),
    quitarPerfilSiTiene: vi.fn(async () => undefined),
    agregarFranja: vi.fn(async () => 5),
    modificarFranja: vi.fn(async () => 1),
    esFranjaDe: vi.fn(async () => true),
    eliminarFranja: vi.fn(async () => 1),
    asignarPerfil: vi.fn(async () => undefined),
    cambiarActiva: vi.fn(async () => undefined),
    reiniciar: vi.fn(async () => undefined),
    ...sobre,
  };
  const auditoria = {
    agendaActiva: vi.fn(async () => false),
    foto: vi.fn(async () => new Map()),
    registrar: vi.fn(async () => []),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new JornadaService(
    repo as unknown as JornadaRepositorio,
    auditoria as unknown as AuditoriaUsuarioNominaService,
    transacciones,
    { ahora: () => new Date(2026, 11, 8, 9, 30, 0) },
  );
  return { repo, auditoria, servicio };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('JornadaService (api_jornada)', () => {
  it('ver: la jornada completa como el _formatFull del PHP', async () => {
    const { servicio } = crear();
    const r = await servicio.ver(actor, 3);
    expect(r.jornada).toEqual({
      rowid: 9,
      fk_user: 3,
      fk_iac_profile: null,
      profile_label: null,
      active: 1,
    });
    expect(r.segments).toEqual([
      { rowid: 4, day_of_week: 1, time_start: '08:00', time_end: '12:00' },
    ]);
    expect(r.profiles).toEqual([{ rowid: 2, label: 'Oficina' }]);
    expect(r.allowedDays).toEqual([1, 2, 3, 4, 5]);
    expect(r.fcEvents).toHaveLength(1);
    expect(r.schedule_config.semana_habil_label).toBe('Lunes a Viernes');
  });

  it('usuario que no existe: 404', async () => {
    const { servicio } = crear({ existeUsuario: vi.fn(async () => false) });
    expect(await error(servicio.ver(actor, 99))).toMatchObject({ status: 404 });
    expect(await error(servicio.reiniciar(actor, 99))).toMatchObject({ status: 404 });
  });

  it('sin integrosac: sin perfiles y sin franjas de perfil', async () => {
    const { servicio, repo } = crear({
      hayPerfilesHorario: vi.fn(async () => false),
      jornada: vi.fn(async () => ({
        id: 9,
        idUsuario: 3,
        idPerfilHorario: 7,
        perfilHorario: null,
        activa: true,
      })),
    });
    const r = await servicio.ver(actor, 3);
    expect(r.profiles).toEqual([]);
    expect(r.fcEvents).toEqual([]);
    expect(r.segments).toEqual([]);
    expect(repo.perfilesHorario).not.toHaveBeenCalled();
    expect(repo.franjasPerfil).not.toHaveBeenCalled();
  });

  it('agregar franja: crea la jornada, quita el perfil y audita', async () => {
    const { servicio, repo, auditoria } = crear();
    await servicio.agregarFranja(actor, 3, {
      day_of_week: 2,
      time_start: '08:00',
      time_end: '12:00',
    });
    expect(repo.asegurarJornada).toHaveBeenCalledWith('tx', 3);
    expect(repo.quitarPerfilSiTiene).toHaveBeenCalledWith('tx', 9);
    expect(repo.agregarFranja).toHaveBeenCalledWith('tx', 9, {
      dia: 2,
      inicio: '08:00:00',
      fin: '12:00:00',
    });
    expect(repo.existeUsuario).toHaveBeenCalledWith('tx', 3, 1, true);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      'tx',
      expect.objectContaining({
        pestana: 'nomina',
        idUsuario: 3,
        idAutor: 1,
        ahora: '2026-12-08 09:30:00',
      }),
    );
  });

  it('franja: día no permitido, horas inválidas, al revés o cruzada', async () => {
    const { servicio, repo } = crear();
    expect(
      await error(
        servicio.agregarFranja(actor, 3, {
          day_of_week: 6,
          time_start: '08:00',
          time_end: '12:00',
        }),
      ),
    ).toEqual({ status: 400, error: 'Día no permitido para la jornada del empleado' });
    expect(
      await error(
        servicio.agregarFranja(actor, 3, { day_of_week: 1, time_start: '8', time_end: '12:00' }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        servicio.agregarFranja(actor, 3, {
          day_of_week: 1,
          time_start: '12:00',
          time_end: '08:00',
        }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        servicio.agregarFranja(actor, 3, {
          day_of_week: 9,
          time_start: '08:00',
          time_end: '12:00',
        }),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await error(
        servicio.agregarFranja(actor, 3, {
          day_of_week: 1,
          time_start: '11:00',
          time_end: '14:00',
        }),
      ),
    ).toEqual({ status: 409, error: 'La franja se cruza con la del lunes de 08:00 a 12:00.' });
    // Una franja pegada a otra no se cruza
    await servicio.agregarFranja(actor, 3, {
      day_of_week: 1,
      time_start: '12:00',
      time_end: '14:00',
    });
    expect(repo.agregarFranja).toHaveBeenCalledTimes(1);
  });

  it('modificar una franja: la propia no cuenta como cruce; de otro empleado 404', async () => {
    const { servicio, repo } = crear();
    await servicio.modificarFranja(actor, 3, 4, {
      day_of_week: 1,
      time_start: '07:00',
      time_end: '11:00',
    });
    expect(repo.modificarFranja).toHaveBeenCalledWith('tx', 3, {
      id: 4,
      dia: 1,
      inicio: '07:00:00',
      fin: '11:00:00',
    });
    const otro = crear({ esFranjaDe: vi.fn(async () => false) });
    expect(
      await error(
        otro.servicio.modificarFranja(actor, 3, 77, {
          day_of_week: 1,
          time_start: '07:00',
          time_end: '11:00',
        }),
      ),
    ).toMatchObject({ status: 404 });
    expect(otro.repo.modificarFranja).not.toHaveBeenCalled();
  });

  it('eliminar una franja de otro empleado: 404', async () => {
    const { servicio } = crear({ eliminarFranja: vi.fn(async () => 0) });
    expect(await error(servicio.eliminarFranja(actor, 3, 77))).toMatchObject({ status: 404 });
  });

  it('asignar perfil: conflicto de días 422 con el cuerpo del PHP', async () => {
    const { servicio, repo } = crear({ diasPerfil: vi.fn(async () => [1, 6, 0]) });
    expect(await error(servicio.asignarPerfil(actor, 3, { profile_id: 2 }))).toEqual({
      status: 422,
      error: 'CONFLICT',
      conflicting_days: [6, 0],
      message: 'El perfil tiene franjas para días fuera de la jornada del empleado.',
    });
    expect(repo.asignarPerfil).not.toHaveBeenCalled();
  });

  it('asignar perfil: válido, null (franjas propias), inexistente o sin integrosac', async () => {
    const { servicio, repo } = crear();
    await servicio.asignarPerfil(actor, 3, { profile_id: '2' });
    expect(repo.asignarPerfil).toHaveBeenLastCalledWith('tx', 3, 2);
    await servicio.asignarPerfil(actor, 3, { profile_id: null });
    expect(repo.asignarPerfil).toHaveBeenLastCalledWith('tx', 3, null);
    expect(await error(servicio.asignarPerfil(actor, 3, { profile_id: 'x' }))).toMatchObject({
      status: 400,
    });
    const sin = crear({ existePerfilHorario: vi.fn(async () => false) });
    expect(await error(sin.servicio.asignarPerfil(actor, 3, { profile_id: 5 }))).toMatchObject({
      status: 404,
    });
    const sinIac = crear({ hayPerfilesHorario: vi.fn(async () => false) });
    expect(await error(sinIac.servicio.asignarPerfil(actor, 3, { profile_id: 5 }))).toMatchObject({
      status: 404,
    });
  });

  it('activar crea la jornada; desactivar no; valor inválido 400', async () => {
    const { servicio, repo } = crear();
    await servicio.cambiarActiva(actor, 3, { active: false });
    expect(repo.asegurarJornada).not.toHaveBeenCalled();
    expect(repo.cambiarActiva).toHaveBeenLastCalledWith('tx', 3, false);
    await servicio.cambiarActiva(actor, 3, {});
    expect(repo.asegurarJornada).toHaveBeenCalledWith('tx', 3);
    expect(repo.cambiarActiva).toHaveBeenLastCalledWith('tx', 3, true);
    expect(await error(servicio.cambiarActiva(actor, 3, { active: 'si' }))).toMatchObject({
      status: 400,
    });
  });
});
