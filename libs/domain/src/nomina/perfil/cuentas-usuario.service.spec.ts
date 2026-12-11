import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CuentasUsuarioService } from './cuentas-usuario.service.js';

const usuario = (id: number, admin = false) => ({
  id,
  login: `u${id}`,
  nombre: 'U',
  admin,
  entity: 1,
});
const con =
  (...permisos: string[]) =>
  (p: string) =>
    permisos.includes(p);

function crear() {
  const repo = {
    ejecutorLectura: () => ({}),
    cuentas: vi.fn(async () => []),
    bancosAch: vi.fn(async () => [{ rowid: 1, codigo: '1007', nombre: 'BANCOLOMBIA' }]),
    existeBancoAch: vi.fn(async (_e: unknown, id: number) => id === 1),
    bloquearCuenta: vi.fn(async (_t: unknown, idC: number) => idC === 4),
    crear: vi.fn(async () => 11),
    actualizar: vi.fn(),
    guardarExtras: vi.fn(),
    marcarPredeterminada: vi.fn(),
    eliminar: vi.fn(),
  };
  const perfil = {
    ejecutorLectura: () => ({}),
    usuario: vi.fn(async (_e: unknown, id: number) => (id === 3 ? { id: 3 } : null)),
    bloquearUsuario: vi.fn(async (_t: unknown, id: number) => id === 3),
  };
  const auditoria = {
    agendaActiva: vi.fn(async () => false),
    foto: vi.fn(async () => new Map()),
    registrar: vi.fn(async () => []),
  };
  const cuentaPago = { sincronizarClasico: vi.fn(async () => undefined) };
  const servicio = new CuentasUsuarioService(
    repo as never,
    perfil as never,
    auditoria as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 8, 10, 0, 0) },
    cuentaPago as never,
  );
  return { servicio, repo, auditoria, cuentaPago };
}

describe('CuentasUsuarioService', () => {
  it('ver: user.user.lire, administrador o el propio usuario; editable según user/bank.php', async () => {
    const { servicio } = crear();
    await expect(servicio.listar(usuario(8), 3, con())).rejects.toBeInstanceOf(ForbiddenException);
    await expect(servicio.listar(usuario(3), 3, con())).resolves.toMatchObject({ editable: false });
    await expect(servicio.listar(usuario(3), 3, con('user.self.creer'))).resolves.toMatchObject({
      editable: true,
    });
    await expect(
      servicio.listar(usuario(8), 3, con('user.user.lire', 'hrm.employee.write')),
    ).resolves.toMatchObject({ editable: true });
    await expect(servicio.listar(usuario(8, true), 99, con())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('Corrige Dolibarr: escribir exige permiso (la API no revisaba ninguno)', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.guardar(usuario(8), 3, null, { bank: 'B' }, con('user.user.lire')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(servicio.eliminar(usuario(8), 3, 4, con())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('crear: queda como la única predeterminada, con banco ACH y tipo (S si no es D)', async () => {
    const { servicio, repo, auditoria, cuentaPago } = crear();
    await expect(
      servicio.guardar(
        usuario(8),
        3,
        null,
        { label: 'Nómina', bank: 'B', number: 123, fk_banco_pago: '1', tipo_cuenta: 'X' },
        con('salaries.write'),
      ),
    ).resolves.toEqual({ rowid: 11 });
    const datos = {
      label: 'Nómina',
      bank: 'B',
      number: '123',
      iban: '',
      bic: '',
      idBancoPago: 1,
      tipoCuenta: 'S',
    };
    expect(repo.crear).toHaveBeenCalledWith({}, 3, 1, datos);
    expect(repo.marcarPredeterminada).toHaveBeenCalledWith({}, 11, 3);
    expect(repo.guardarExtras).toHaveBeenCalledWith({}, 11, datos);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ pestana: 'banco', idUsuario: 3, idAutor: 8 }),
    );
    // Copia al ERP clásico en la misma transacción.
    expect(cuentaPago.sincronizarClasico).toHaveBeenCalledWith({}, 3);
  });

  it('editar y eliminar también copian la cuenta de pago al ERP clásico (misma transacción)', async () => {
    const { servicio, cuentaPago } = crear();
    const todo = () => true;
    await servicio.guardar(usuario(1, true), 3, 4, { number: '0123' }, todo);
    expect(cuentaPago.sincronizarClasico).toHaveBeenCalledTimes(1);
    await servicio.eliminar(usuario(1, true), 3, 4, todo);
    expect(cuentaPago.sincronizarClasico).toHaveBeenCalledTimes(2);
    expect(cuentaPago.sincronizarClasico).toHaveBeenLastCalledWith({}, 3);
    // Si la cuenta no es del usuario no se llega a copiar nada.
    await expect(servicio.eliminar(usuario(1, true), 3, 9, todo)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(cuentaPago.sincronizarClasico).toHaveBeenCalledTimes(2);
  });

  it('Corrige Dolibarr: editar o eliminar una cuenta de otro usuario → 404', async () => {
    const { servicio, repo } = crear();
    const todo = () => true;
    await expect(servicio.guardar(usuario(1, true), 3, 9, {}, todo)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(servicio.eliminar(usuario(1, true), 3, 9, todo)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repo.guardarExtras).not.toHaveBeenCalled();
    expect(repo.eliminar).not.toHaveBeenCalled();
    await servicio.guardar(usuario(1, true), 3, 4, { tipo_cuenta: 'D' }, todo);
    expect(repo.actualizar).toHaveBeenCalledWith(
      {},
      4,
      3,
      expect.objectContaining({ tipoCuenta: 'D' }),
    );
    expect(repo.marcarPredeterminada).not.toHaveBeenCalled();
    await expect(servicio.eliminar(usuario(1, true), 3, 4, todo)).resolves.toEqual({ rowid: 4 });
  });

  it('Corrige Dolibarr: textos más largos que la columna o banco ACH inexistente → 400', async () => {
    const { servicio } = crear();
    const todo = () => true;
    await expect(
      servicio.guardar(usuario(1, true), 3, null, { label: 'x'.repeat(31) }, todo),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.guardar(usuario(1, true), 3, null, { bic: 'ABCDEFGHIJKL' }, todo),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.guardar(usuario(1, true), 3, null, { fk_banco_pago: 99 }, todo),
    ).rejects.toMatchObject({ response: { error: 'El banco ACH no existe.' } });
  });
});
