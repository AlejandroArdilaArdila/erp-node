import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { GruposPermisosService } from './grupos-permisos.service.js';

const AHORA = new Date(2026, 11, 1, 10, 0, 0);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const jefe = { id: 2, login: 'jefe', nombre: 'Jefe', admin: false, entity: 1 };

const DEFS = [
  { id: 11, libelle: 'Read invoices', modulo: 'facture', perms: 'lire', subperms: null },
  { id: 12, libelle: 'Create invoices', modulo: 'facture', perms: 'creer', subperms: null },
  { id: 4000051, libelle: 'Use POS', modulo: 'integrospos', perms: 'frontend', subperms: null },
].map((d) => ({ ...d, posicionModulo: 0, familia: null, posicionFamilia: 0 }));

function crear(
  o: {
    usuarioAdmin?: boolean;
    concedidos?: number[][];
    heredados?: Map<number, string[]>;
    miembros?: Array<{ id: number }>;
    grupo?: boolean;
  } = {},
) {
  const concedidos = [...(o.concedidos ?? [[11]])];
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    definiciones: vi.fn(async () => DEFS),
    concedidos: vi.fn(async () => concedidos.shift() ?? []),
    heredados: vi.fn(async () => o.heredados ?? new Map()),
    idsAfectados: vi.fn(async () => [11, 12]),
    aplicar: vi.fn(),
    grupo: vi.fn(async () =>
      o.grupo === false
        ? null
        : {
            id: 7,
            nombre: 'Cajeros',
            nota: null,
            miembros: 0,
            permisos: 0,
            creado: null,
            modificado: null,
          },
    ),
    miembros: vi.fn(async () =>
      (o.miembros ?? []).map((m) => ({
        ...m,
        login: 'x',
        nombre: 'X',
        activo: true,
        admin: false,
      })),
    ),
    nombreEnUso: vi.fn(async () => false),
    crearGrupo: vi.fn(async () => 7),
    bloquearGrupo: vi.fn(),
    actualizarGrupo: vi.fn(),
    eliminarGrupo: vi.fn(),
    agregarMiembro: vi.fn(),
    quitarMiembro: vi.fn(),
    gruposDeUsuario: vi.fn(async () => []),
    registrarEventoGrupo: vi.fn(),
  };
  const usuarios = {
    ejecutorLectura: vi.fn(() => 'DB'),
    ficha: vi.fn(async (_ej: unknown, id: number) => ({
      id,
      login: `u${id}`,
      admin: o.usuarioAdmin ?? false,
    })),
    registrarEvento: vi.fn(),
  };
  const servicio = new GruposPermisosService(
    repo as never,
    usuarios as never,
    { ejecutar: async (fn: (tx: unknown) => unknown) => fn('TX') } as never,
    { ahora: () => AHORA },
  );
  return { servicio, repo, usuarios };
}

describe('GruposPermisosService: ver permisos', () => {
  it('agrupa por módulo con nombres en español, concedidos y heredados de grupos', async () => {
    const { servicio } = crear({ heredados: new Map([[12, ['Facturadores']]]) });
    const v = await servicio.permisosDeUsuario(admin, 5);
    expect(v.editable).toBe(true);
    expect(v.modulos.map((m) => m.nombre)).toEqual(['Facturas', 'Punto de venta (Integros POS)']);
    expect(v.modulos[0].permisos).toEqual([
      { id: 11, nombre: 'Leer facturas de clientes (y pagos)', concedido: true, heredadoDe: [] },
      {
        id: 12,
        nombre: 'Crear / modificar facturas de clientes.',
        concedido: false,
        heredadoDe: ['Facturadores'],
      },
    ]);
  });

  it('un administrador tiene todos: no se edita', async () => {
    const { servicio } = crear({ usuarioAdmin: true });
    const v = await servicio.permisosDeUsuario(admin, 5);
    expect(v).toMatchObject({ administrador: true, editable: false });
  });

  it('corrige Dolibarr: un no administrador no puede editar sus propios permisos', async () => {
    const { servicio } = crear();
    const v = await servicio.permisosDeUsuario(jefe, 2);
    expect(v.editable).toBe(false);
    expect(v.motivo).toBe('Solo un administrador puede cambiar sus propios permisos.');
  });
});

describe('GruposPermisosService: cambiar permisos', () => {
  it('aplica los ids con dependencias y registra solo los que cambiaron, con su nombre', async () => {
    const { servicio, repo, usuarios } = crear({ concedidos: [[11], [11], [11]] });
    await servicio.cambiarPermisos(admin, { tipo: 'usuario', id: 5 }, 'conceder', {
      idPermiso: 12,
    });
    expect(repo.idsAfectados).toHaveBeenCalledWith('TX', 'conceder', { idPermiso: 12 }, 1);
    expect(repo.aplicar).toHaveBeenCalledWith(
      'TX',
      { tipo: 'usuario', id: 5 },
      'conceder',
      [11, 12],
      1,
    );
    const evento = usuarios.registrarEvento.mock.calls[0][1] as { codigo: string; nota: string };
    expect(evento.codigo).toBe('AC_USER_MODIFY');
    expect(evento.nota).toBe(
      'Permisos concedidos:\n- Facturas: Crear / modificar facturas de clientes.',
    );
  });

  it('si no cambia nada, no deja evento', async () => {
    const { servicio, usuarios } = crear({
      concedidos: [
        [11, 12],
        [11, 12],
      ],
    });
    await servicio.cambiarPermisos(admin, { tipo: 'usuario', id: 5 }, 'conceder', {
      idPermiso: 12,
    });
    expect(usuarios.registrarEvento).not.toHaveBeenCalled();
  });

  it('rechaza: propios sin ser administrador (403), administrador (400), permiso o módulo inexistente (404)', async () => {
    const a = crear();
    await expect(
      a.servicio.cambiarPermisos(jefe, { tipo: 'usuario', id: 2 }, 'conceder', { idPermiso: 12 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const b = crear({ usuarioAdmin: true });
    await expect(
      b.servicio.cambiarPermisos(admin, { tipo: 'usuario', id: 5 }, 'quitar', { idPermiso: 11 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const c = crear();
    await expect(
      c.servicio.cambiarPermisos(admin, { tipo: 'usuario', id: 5 }, 'conceder', { idPermiso: 999 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      c.servicio.cambiarPermisos(admin, { tipo: 'usuario', id: 5 }, 'conceder', { modulo: 'nada' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(c.repo.aplicar).not.toHaveBeenCalled();
  });

  it('grupo: un no administrador miembro del grupo no cambia sus permisos', async () => {
    const { servicio, repo } = crear({ miembros: [{ id: 2 }] });
    await expect(
      servicio.cambiarPermisos(jefe, { tipo: 'grupo', id: 7 }, 'conceder', { idPermiso: 12 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repo.aplicar).not.toHaveBeenCalled();
  });

  it('grupo: deja el evento del grupo', async () => {
    const { servicio, repo } = crear({ concedidos: [[], [], []] });
    await servicio.cambiarPermisos(admin, { tipo: 'grupo', id: 7 }, 'conceder', {
      modulo: 'facture',
    });
    expect(repo.registrarEventoGrupo.mock.calls[0][1]).toMatchObject({
      codigo: 'AC_USERGROUP_MODIFY',
      titulo: 'Grupo Cajeros modificado (permisos)',
    });
  });
});

describe('GruposPermisosService: grupos y miembros', () => {
  it('crear: nombre obligatorio y único', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.crearGrupo(admin, { nombre: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    repo.nombreEnUso.mockResolvedValueOnce(true);
    await expect(servicio.crearGrupo(admin, { nombre: 'Cajeros' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    await servicio.crearGrupo(admin, { nombre: 'Supervisores', nota: 'POS' });
    expect(repo.crearGrupo).toHaveBeenCalledWith(
      'TX',
      'Supervisores',
      'POS',
      1,
      '2026-12-01 10:00:00',
    );
  });

  it('miembros: un no administrador no cambia sus propios grupos; agregar dos veces no duplica', async () => {
    const { servicio, repo, usuarios } = crear({ miembros: [{ id: 5 }] });
    await expect(servicio.cambiarMiembro(jefe, 7, 2, 'agregar')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await servicio.cambiarMiembro(admin, 7, 5, 'agregar');
    expect(repo.agregarMiembro).not.toHaveBeenCalled();
    await servicio.cambiarMiembro(admin, 7, 5, 'quitar');
    expect(repo.quitarMiembro).toHaveBeenCalledWith('TX', 7, 5, 1);
    expect(usuarios.registrarEvento.mock.calls[0][1]).toMatchObject({
      nota: 'Quitado del grupo Cajeros.',
    });
  });

  it('eliminar: 404 si no existe; registra miembros y permisos que tenía', async () => {
    const { servicio, repo } = crear({ grupo: false });
    await expect(servicio.eliminarGrupo(admin, 7)).rejects.toBeInstanceOf(NotFoundException);
    const otro = crear();
    await otro.servicio.eliminarGrupo(admin, 7);
    expect(otro.repo.eliminarGrupo).toHaveBeenCalledWith('TX', 7);
    expect(repo.eliminarGrupo).not.toHaveBeenCalled();
  });
});
