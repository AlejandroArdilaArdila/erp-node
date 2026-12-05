import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { ContactoFicha } from './contactos-tercero.repositorio.js';
import { ContactosTerceroService } from './contactos-tercero.service.js';

const AHORA = new Date(2026, 11, 1, 11, 0, 0);
const ana = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const arg = (fn: { mock: { calls: unknown[][] } }, i: number): unknown => fn.mock.calls[0]?.[i];

const CONTACTO: ContactoFicha = {
  id: 7,
  idTercero: 10,
  nombre: 'Laura',
  apellido: 'Gómez',
  tratamiento: null,
  cargo: 'Compras',
  direccion: null,
  codigoPostal: null,
  ciudad: null,
  idPais: null,
  idDepartamento: null,
  telefono: null,
  telefonoPersonal: null,
  movil: null,
  fax: null,
  correo: 'laura@cliente.co',
  cumpleanos: null,
  privado: false,
  notaPublica: null,
  notaPrivada: null,
  roles: [12],
  sincronizarEcommerce: false,
  activo: true,
  creado: null,
  modificado: null,
  idCreadoPor: 9,
};
const ENTRADA = {
  nombre: 'Laura',
  apellido: 'Gómez',
  cargo: 'Compras',
  correo: 'laura@cliente.co',
  roles: [12],
};

function crear(
  o: { contacto?: ContactoFicha | null; usos?: Partial<Record<string, number>> } = {},
) {
  let contacto = o.contacto === undefined ? { ...CONTACTO } : o.contacto;
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    ficha: vi.fn(async () => (contacto ? { ...contacto } : null)),
    deTercero: vi.fn(async () => [CONTACTO]),
    bloquear: vi.fn(),
    crear: vi.fn(async () => {
      contacto = { ...CONTACTO, id: 8, idCreadoPor: 4 };
      return 8;
    }),
    actualizar: vi.fn(),
    cambiarEstado: vi.fn(),
    guardarExtras: vi.fn(),
    guardarRoles: vi.fn(),
    usos: vi.fn(async () => ({
      documentos: 0,
      facturasContacto: 0,
      eventos: 0,
      usuarios: 0,
      ...o.usos,
    })),
    eliminar: vi.fn(),
    enEcommerce: vi.fn(async () => false),
    marcarEcommerce: vi.fn(),
    registrarEvento: vi.fn(async () => 55),
    registrarCambios: vi.fn(),
    catalogos: vi.fn(async () => ({
      tratamientos: [{ codigo: 'MLE', texto: 'Mademoiselle' }],
      roles: [
        { id: 12, elemento: 'facture', codigo: 'BILLING', texto: 'Customer billing manager' },
      ],
    })),
    tratamientoExiste: vi.fn(async (_e: unknown, c: string) => c === 'MR'),
    rolesValidos: vi.fn(async (_e: unknown, ids: number[]) => new Set(ids.filter((i) => i !== 99))),
  };
  const terceros = {
    ejecutorLectura: () => 'DB',
    ficha: vi.fn(async (_e: unknown, id: number) => (id === 10 ? { id: 10 } : null)),
    existePais: vi.fn(async () => true),
    departamentos: vi.fn(async () => [{ id: 244, texto: 'Antioquia' }]),
  };
  const consts: Record<string, string> = {
    MAIN_MODULE_AGENDA: '1',
    MAIN_AGENDA_ACTIONAUTO_CONTACT_CREATE: '1',
    MAIN_AGENDA_ACTIONAUTO_CONTACT_MODIFY: '1',
    MAIN_AGENDA_ACTIONAUTO_CONTACT_DELETE: '1',
  };
  const servicio = new ContactosTerceroService(
    repo as never,
    terceros as never,
    {
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    { valores: async (n: string[]) => new Map(n.map((k) => [k, consts[k] ?? ''])) } as never,
    { ahora: () => AHORA },
  );
  return { servicio, repo };
}

describe('ContactosTerceroService', () => {
  it('catálogos en español (corrige "Milisegundo" de es_ES)', async () => {
    const c = await crear().servicio.catalogos();
    expect(c.tratamientos).toEqual([{ codigo: 'MLE', texto: 'Señorita' }]);
    expect(c.roles).toEqual([{ id: 12, grupo: 'Facturas', texto: 'Facturación' }]);
  });

  it('listar: el administrador ve los privados de todos; los demás, los suyos', async () => {
    const { servicio, repo } = crear();
    await servicio.listar(ana, 10);
    await servicio.listar(admin, 10);
    expect((repo.deTercero.mock.calls as unknown[][]).map((c) => c[1])).toEqual([4, null]);
    await expect(servicio.listar(ana, 404)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('crear: roles, e-commerce marcado desde el alta y evento con el nombre', async () => {
    const { servicio, repo } = crear();
    await servicio.crear(ana, 10, { ...ENTRADA, sincronizarEcommerce: true });
    expect(repo.guardarRoles).toHaveBeenCalledWith('TX', 8, 10, [12], 1, '2026-12-01 11:00:00');
    expect(repo.marcarEcommerce).toHaveBeenCalledWith('TX', 8);
    expect(arg(repo.registrarEvento, 1)).toMatchObject({
      codigo: 'AC_CONTACT_CREATE',
      titulo: 'Contacto Laura Gómez creado',
      idTercero: 10,
    });
  });

  it('valida apellido, correo, longitudes de la base, tratamiento y roles', async () => {
    const { servicio } = crear();
    for (const malo of [
      { apellido: '' },
      { correo: 'malo' },
      { apellido: 'x'.repeat(51) },
      { movil: '1'.repeat(31) },
      { tratamiento: 'XX' },
      { roles: [99] },
      { cumpleanos: '01/02/2000' },
    ]) {
      await expect(servicio.crear(ana, 10, { ...ENTRADA, ...malo })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it('editar: sin cambios no escribe; con cambios, evento con nombre y auditoría', async () => {
    const igual = crear();
    await igual.servicio.actualizar(ana, 10, 7, ENTRADA);
    expect(igual.repo.actualizar).not.toHaveBeenCalled();

    const { servicio, repo } = crear();
    await servicio.actualizar(ana, 10, 7, { ...ENTRADA, cargo: 'Gerente' });
    expect(repo.guardarRoles).not.toHaveBeenCalled();
    expect(arg(repo.registrarEvento, 1)).toMatchObject({
      codigo: 'AC_CONTACT_MODIFY',
      titulo: 'Contacto Laura Gómez modificado',
    });
    expect(arg(repo.registrarCambios, 1)).toMatchObject({
      idEvento: 55,
      cambios: [
        {
          campo: 'contacto_7_cargo',
          etiqueta: 'Laura Gómez: Cargo',
          antes: 'Compras',
          despues: 'Gerente',
        },
      ],
    });
  });

  it('contacto de otro tercero o privado ajeno: 404 (el administrador sí lo ve)', async () => {
    await expect(crear().servicio.actualizar(ana, 11, 7, ENTRADA)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const privado = { ...CONTACTO, privado: true };
    await expect(
      crear({ contacto: privado }).servicio.actualizar(ana, 10, 7, ENTRADA),
    ).rejects.toBeInstanceOf(NotFoundException);
    await crear({ contacto: privado }).servicio.actualizar(admin, 10, 7, {
      ...ENTRADA,
      privado: true,
    });
  });

  it('desactivar deja auditoría sin evento (como CONTACT_ENABLEDISABLE)', async () => {
    const { servicio, repo } = crear();
    await servicio.cambiarEstado(ana, 10, 7, { activo: false });
    expect(repo.cambiarEstado).toHaveBeenCalledWith('TX', 7, false, 4);
    expect(repo.registrarEvento).not.toHaveBeenCalled();
    expect(arg(repo.registrarCambios, 1)).toMatchObject({
      cambios: [{ antes: 'Activo', despues: 'Inactivo' }],
    });
  });

  it('corrige Dolibarr: no se elimina un contacto usado en documentos; sin usos sí', async () => {
    const usado = crear({ usos: { documentos: 2, eventos: 1 } });
    expect(await usado.servicio.eliminable(ana, 10, 7)).toEqual({
      eliminable: false,
      motivos: ['es contacto de 2 documento(s)', 'tiene 1 evento(s) en la agenda'],
    });
    await expect(usado.servicio.eliminar(ana, 10, 7)).rejects.toBeInstanceOf(ConflictException);
    expect(usado.repo.eliminar).not.toHaveBeenCalled();

    const { servicio, repo } = crear();
    await servicio.eliminar(ana, 10, 7);
    expect(repo.eliminar).toHaveBeenCalledWith('TX', 7);
    expect(arg(repo.registrarEvento, 1)).toMatchObject({
      codigo: 'AC_CONTACT_DELETE',
      idContacto: null,
    });
  });
});
