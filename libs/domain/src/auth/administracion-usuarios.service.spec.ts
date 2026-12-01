import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { verificarPasswordDolibarr } from '@erp/dolibarr';
import type { UsuarioFicha } from './administracion-usuarios.repositorio.js';
import { AdministracionUsuariosService, diferencias } from './administracion-usuarios.service.js';

const AHORA = new Date(2026, 11, 1, 9, 30, 0);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const comun = { id: 2, login: 'jefe', nombre: 'Jefe', admin: false, entity: 1 };

const ficha = (p: Partial<UsuarioFicha> = {}): UsuarioFicha => ({
  id: 5,
  login: 'cajero',
  nombre: 'Ana',
  apellido: 'Gómez',
  correo: null,
  cargo: 'Cajera',
  admin: false,
  empleado: true,
  activo: true,
  ultimoIngreso: null,
  telefono: null,
  movil: null,
  idSupervisor: null,
  supervisor: null,
  creado: null,
  modificado: null,
  ultimoCambioClave: null,
  grupos: [],
  ...p,
});

const DATOS = {
  login: 'cajero',
  nombre: 'Ana',
  apellido: 'Gómez',
  correo: null,
  telefono: null,
  movil: null,
  cargo: 'Cajera',
  admin: false,
  empleado: true,
  idSupervisor: null,
};

function crear(
  opciones: { usuario?: UsuarioFicha | null; otrosAdmins?: number; registros?: string[] } = {},
) {
  const usuario = opciones.usuario === undefined ? ficha() : opciones.usuario;
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    listar: vi.fn(async () => []),
    ficha: vi.fn(async () => usuario),
    loginEnUso: vi.fn(async () => false),
    existeUsuario: vi.fn(async () => true),
    otrosAdminsActivos: vi.fn(async () => opciones.otrosAdmins ?? 1),
    bloquear: vi.fn(),
    crear: vi.fn(async () => 42),
    actualizar: vi.fn(),
    cambiarEstado: vi.fn(),
    cambiarClave: vi.fn(),
    cerrarSesiones: vi.fn(),
    eliminar: vi.fn(),
    registrarEvento: vi.fn(),
  };
  const referencias = {
    registrosDe: vi.fn(async () => ({
      tablas: opciones.registros ?? [],
      sinRevisar: [] as string[],
    })),
  };
  const transacciones = { ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')) };
  const constantes = {
    valores: vi.fn(async (n: string[]) => new Map(n.map((k) => [k, '1']))),
  };
  const servicio = new AdministracionUsuariosService(
    repo as never,
    referencias as never,
    transacciones as never,
    constantes as never,
    { ahora: () => AHORA },
  );
  return { servicio, repo, referencias };
}

describe('AdministracionUsuariosService: crear', () => {
  it('crea con la clave en bcrypt de Dolibarr ($2y$) y deja el evento AC_USER_CREATE', async () => {
    const { servicio, repo } = crear();
    await servicio.crear(admin, { ...DATOS, clave: 'Clave-Segura-1' });
    const [, datos, hash, entity, autor, ahora] = repo.crear.mock.calls[0] as unknown as [
      unknown,
      typeof DATOS,
      string,
      number,
      number,
      string,
    ];
    expect(datos.login).toBe('cajero');
    expect(hash).toMatch(/^\$2y\$10\$/);
    await expect(
      verificarPasswordDolibarr('Clave-Segura-1', { passCrypted: hash, passPlano: null }),
    ).resolves.toBe(true);
    expect([entity, autor, ahora]).toEqual([1, 1, '2026-12-01 09:30:00']);
    expect(repo.registrarEvento.mock.calls[0][1]).toMatchObject({
      codigo: 'AC_USER_CREATE',
      titulo: 'Usuario cajero creado',
      idUsuario: 42,
      idAutor: 1,
    });
    // Nunca la clave en el evento.
    expect(JSON.stringify(repo.registrarEvento.mock.calls)).not.toContain('Clave-Segura-1');
  });

  it('valida login, correo y clave', async () => {
    const { servicio, repo } = crear();
    for (const malo of [
      { ...DATOS, login: 'con espacio', clave: 'Clave-Segura-1' },
      { ...DATOS, login: 'a@b', clave: 'Clave-Segura-1' },
      { ...DATOS, correo: 'no-es-correo', clave: 'Clave-Segura-1' },
      { ...DATOS, clave: 'corta' },
      { ...DATOS, clave: 'x'.repeat(73) },
      { ...DATOS, clave: 'Clave-Segura-1', extra: 1 },
    ]) {
      await expect(servicio.crear(admin, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('409 si el login ya existe; 403 si un no administrador crea un administrador', async () => {
    const { servicio, repo } = crear();
    repo.loginEnUso.mockResolvedValueOnce(true);
    await expect(
      servicio.crear(admin, { ...DATOS, clave: 'Clave-Segura-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      servicio.crear(comun, { ...DATOS, admin: true, clave: 'Clave-Segura-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('AdministracionUsuariosService: editar', () => {
  it('guarda y deja en el evento solo lo que cambió', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(admin, 5, { ...DATOS, cargo: 'Supervisora', movil: '300' });
    expect(repo.bloquear).toHaveBeenCalledWith('TX', 5);
    expect(repo.actualizar).toHaveBeenCalled();
    const nota = (repo.registrarEvento.mock.calls[0][1] as { nota: string }).nota;
    expect(nota).toContain('Cargo: Cajera -> Supervisora');
    expect(nota).toContain('Móvil: (vacío) -> 300');
    expect(nota).not.toContain('Nombre');
  });

  it('sin cambios no escribe nada', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(admin, 5, DATOS);
    expect(repo.actualizar).not.toHaveBeenCalled();
    expect(repo.registrarEvento).not.toHaveBeenCalled();
  });

  it('no se quita a sí mismo el rol de administrador ni deja el sistema sin administradores', async () => {
    const yo = crear({ usuario: ficha({ id: 1, login: 'admin', admin: true }) });
    await expect(
      yo.servicio.actualizar(admin, 1, { ...DATOS, login: 'admin', admin: false }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const ultimo = crear({ usuario: ficha({ admin: true }), otrosAdmins: 0 });
    await expect(ultimo.servicio.actualizar(admin, 5, DATOS)).rejects.toMatchObject({
      response: { error: 'Debe quedar al menos un administrador activo.' },
    });
  });

  it('un no administrador no edita administradores ni da el rol', async () => {
    const a = crear({ usuario: ficha({ admin: true }) });
    await expect(a.servicio.actualizar(comun, 5, { ...DATOS, admin: true })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const b = crear();
    await expect(b.servicio.actualizar(comun, 5, { ...DATOS, admin: true })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('404 si no existe; no puede ser su propio supervisor', async () => {
    const { servicio } = crear({ usuario: null });
    await expect(servicio.actualizar(admin, 5, DATOS)).rejects.toBeInstanceOf(NotFoundException);
    const otro = crear();
    await expect(
      otro.servicio.actualizar(admin, 5, { ...DATOS, idSupervisor: 5 }),
    ).rejects.toMatchObject({
      response: { error: 'Un usuario no puede ser su propio supervisor.' },
    });
  });
});

describe('AdministracionUsuariosService: estado y clave', () => {
  it('desactivar cierra sus sesiones y deja el evento', async () => {
    const { servicio, repo } = crear();
    await servicio.cambiarEstado(admin, 5, { activo: false });
    expect(repo.cambiarEstado).toHaveBeenCalledWith('TX', 5, false, 1);
    expect(repo.cerrarSesiones).toHaveBeenCalledWith('TX', 5);
    expect(repo.registrarEvento.mock.calls[0][1]).toMatchObject({
      codigo: 'AC_USER_ENABLEDISABLE',
      titulo: 'Usuario cajero desactivado',
    });
  });

  it('nadie se desactiva a sí mismo; no se desactiva al último administrador', async () => {
    const yo = crear({ usuario: ficha({ id: 1, admin: true }) });
    await expect(yo.servicio.cambiarEstado(admin, 1, { activo: false })).rejects.toMatchObject({
      response: { error: 'No puede desactivar su propio usuario.' },
    });
    const ultimo = crear({ usuario: ficha({ admin: true }), otrosAdmins: 0 });
    await expect(ultimo.servicio.cambiarEstado(admin, 5, { activo: false })).rejects.toMatchObject({
      response: { error: 'Debe quedar al menos un administrador activo.' },
    });
  });

  it('cambiar la clave de otro cierra sus sesiones; la propia no', async () => {
    const otro = crear();
    await otro.servicio.cambiarClave(admin, 5, { clave: 'Otra-Clave-22' });
    expect(otro.repo.cambiarClave.mock.calls[0][2]).toMatch(/^\$2y\$10\$/);
    expect(otro.repo.cerrarSesiones).toHaveBeenCalledWith('TX', 5);
    const propio = crear({ usuario: ficha({ id: 2 }) });
    await propio.servicio.cambiarClave(comun, 2, { clave: 'Otra-Clave-22' });
    expect(propio.repo.cerrarSesiones).not.toHaveBeenCalled();
  });
});

describe('AdministracionUsuariosService: eliminar', () => {
  it('sin registros: elimina y deja el evento AC_USER_DELETE', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.eliminable(admin, 5)).resolves.toEqual({ eliminable: true, motivos: [] });
    await servicio.eliminar(admin, 5);
    expect(repo.eliminar).toHaveBeenCalledWith('TX', 5);
    expect(repo.registrarEvento.mock.calls[0][1]).toMatchObject({ codigo: 'AC_USER_DELETE' });
  });

  it('con registros: 409 con las tablas en palabras y sin borrar', async () => {
    const { servicio, repo } = crear({ registros: ['facture', 'tabla_rara'] });
    const r = await servicio.eliminable(admin, 5);
    expect(r.eliminable).toBe(false);
    expect(r.motivos[0]).toBe(
      'Tiene registros en: facturas de venta, tabla_rara. Desactívelo en su lugar.',
    );
    await expect(servicio.eliminar(admin, 5)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.eliminar).not.toHaveBeenCalled();
  });

  it('si una tabla no se pudo revisar, no se elimina', async () => {
    const { servicio, referencias } = crear();
    referencias.registrosDe.mockResolvedValueOnce({ tablas: [], sinRevisar: ['facturedet'] });
    const r = await servicio.eliminable(admin, 5);
    expect(r.eliminable).toBe(false);
    expect(r.motivos[0]).toContain('No se pudo verificar la tabla facturedet');
  });

  it('nadie se elimina a sí mismo ni elimina al único administrador; sin revisar tablas', async () => {
    const yo = crear({ usuario: ficha({ id: 1, admin: true }), otrosAdmins: 0 });
    const r = await yo.servicio.eliminable(admin, 1);
    expect(r.motivos).toEqual([
      'No puede eliminar su propio usuario.',
      'Es el único administrador activo.',
    ]);
    expect(yo.referencias.registrosDe).not.toHaveBeenCalled();
  });
});

describe('diferencias', () => {
  it('muestra sí/no y (vacío)', () => {
    expect(diferencias(ficha(), { ...DATOS, admin: true, cargo: null })).toEqual([
      'Cargo: Cajera -> (vacío)',
      'Administrador: no -> sí',
    ]);
  });
});
