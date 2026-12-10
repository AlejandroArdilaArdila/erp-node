import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FamiliaRepositorio } from './familia.repositorio.js';
import { FamiliaService } from './familia.service.js';

const actor = { id: 5, login: 'n', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

function crear(sobre: Record<string, unknown> = {}) {
  const repo = {
    ejecutorLectura: () => 'db',
    instalada: vi.fn(async () => true),
    existeEmpleado: vi.fn(async () => true),
    deEmpleado: vi.fn(async () => []),
    persona: vi.fn(async () => null),
    hayOtroPrincipal: vi.fn(async () => false),
    quitarPrincipal: vi.fn(async () => undefined),
    crear: vi.fn(async () => 40),
    actualizar: vi.fn(async () => undefined),
    borrar: vi.fn(async () => undefined),
    promoverPrincipal: vi.fn(async () => undefined),
    sinEmergencia: vi.fn(async () => []),
    listado: vi.fn(async () => []),
    ...sobre,
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const reloj = { ahora: () => new Date(2026, 11, 9, 10, 0, 0) };
  const servicio = new FamiliaService(repo as unknown as FamiliaRepositorio, transacciones, reloj);
  return { repo, servicio };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

const contacto = {
  fk_user: 3,
  tipo: 'EMERGENCIA',
  nombre: 'Ana Ruiz',
  parentesco: 'Madre',
  telefono: '300',
};

describe('FamiliaService', () => {
  it('sin la tabla del módulo responde 503', async () => {
    const { servicio } = crear({ instalada: vi.fn(async () => false) });
    expect(await error(servicio.empleado(actor, 3))).toMatchObject({
      status: 503,
      error: expect.stringContaining('actualizar el módulo de Nómina'),
    });
    expect(await servicio.variablesEmpleado(1, 3)).toMatchObject({ '[NUMERO_HIJOS]': '0' });
  });

  it('empleado de otra entidad: 404 (corrige Dolibarr)', async () => {
    const { servicio } = crear({ existeEmpleado: vi.fn(async () => false) });
    expect(await error(servicio.empleado(actor, 3))).toMatchObject({ status: 404 });
    expect(await error(servicio.guardar(actor, contacto))).toMatchObject({ status: 404 });
  });

  it('el primer contacto de emergencia queda principal, con el empleado bloqueado', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.guardar(actor, { ...contacto, principal: 0 });
    expect(r).toMatchObject({ status: 1, rowid: 40 });
    expect(repo.existeEmpleado).toHaveBeenCalledWith('tx', 3, 1, true);
    expect(repo.crear).toHaveBeenCalledWith(
      'tx',
      1,
      expect.objectContaining({ fkUser: 3, nombre: 'Ana Ruiz' }),
      true,
      5,
      '2026-12-09 10:00:00',
    );
    expect(repo.quitarPrincipal).not.toHaveBeenCalled();
  });

  it('marcar otro principal desmarca el anterior; sin marca queda como no principal', async () => {
    const { servicio, repo } = crear({ hayOtroPrincipal: vi.fn(async () => true) });
    await servicio.guardar(actor, { ...contacto, principal: true });
    expect(repo.quitarPrincipal).toHaveBeenCalledWith('tx', 3, 1, 0, 5);
    expect(repo.crear).toHaveBeenLastCalledWith(
      'tx',
      1,
      expect.anything(),
      true,
      5,
      expect.any(String),
    );
    await servicio.guardar(actor, { ...contacto, principal: 0 });
    expect(repo.crear).toHaveBeenLastCalledWith(
      'tx',
      1,
      expect.anything(),
      false,
      5,
      expect.any(String),
    );
  });

  it('editar: registro inexistente 404; validación 400; actualiza', async () => {
    const { servicio, repo } = crear();
    expect(await error(servicio.guardar(actor, { ...contacto, rowid: 9 }))).toMatchObject({
      status: 404,
      error: 'El registro ya no existe. Recarga la pestaña.',
    });
    repo.persona.mockResolvedValue({ fkUser: 3, tipo: 'CARGO', principal: false } as never);
    expect(await error(servicio.guardar(actor, { rowid: 9, nombre: 'Lu' }))).toMatchObject({
      status: 400,
      error: 'Escribe el nombre completo.',
    });
    const r = await servicio.guardar(actor, { rowid: 9, nombre: 'Luis', parentesco: 'Hijo(a)' });
    expect(r.rowid).toBe(9);
    expect(repo.actualizar).toHaveBeenCalledWith(
      'tx',
      9,
      expect.objectContaining({ tipo: 'CARGO' }),
      false,
      5,
    );
  });

  it('eliminar el principal pasa la marca al siguiente', async () => {
    const { servicio, repo } = crear({
      persona: vi.fn(async () => ({ fkUser: 3, tipo: 'EMERGENCIA', principal: true })),
    });
    await servicio.eliminar(actor, { rowid: 7 });
    expect(repo.borrar).toHaveBeenCalledWith('tx', 7);
    expect(repo.promoverPrincipal).toHaveBeenCalledWith('tx', 3, 1);
    const sin = crear();
    expect(await error(sin.servicio.eliminar(actor, { rowid: 7 }))).toMatchObject({ status: 404 });
  });

  it('listado y Excel en el orden de la grilla', async () => {
    const emp = {
      fk_user: 3,
      firstname: 'Ana',
      lastname: 'Ruiz',
      job: null,
      statut: 1,
      personal_mobile: null,
      user_mobile: null,
      cedula: null,
    };
    const { servicio, repo } = crear({
      sinEmergencia: vi.fn(async () => [emp, { ...emp, fk_user: 4, firstname: 'Bea' }]),
    });
    const l = await servicio.listado(actor, { tipo: 'SIN_EMERGENCIA', retirados: '1' });
    expect(l.sin_emergencia).toBe(2);
    expect(repo.sinEmergencia).toHaveBeenCalledWith('db', 1, true, null);
    expect(await error(servicio.excel(actor, { ids: [4] }))).toMatchObject({ status: 400 });
    const x = await servicio.excel(actor, {
      tipo: 'SIN_EMERGENCIA',
      ids: [4, 3],
      columnas: [{ dataField: 'empleado', label: 'Empleado' }],
    });
    expect(x.nombre).toBe('Contactos_empleados_2026-12-09.xlsx');
    expect(repo.sinEmergencia).toHaveBeenLastCalledWith('db', 1, false, [4, 3]);
  });
});
