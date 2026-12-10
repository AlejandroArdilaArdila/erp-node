import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { agruparIca, PerfilNominaService } from './perfil-nomina.service.js';

const actor = {
  id: 1,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;

function crear() {
  const repo = {
    ejecutorLectura: () => ({}),
    usuario: vi.fn(async (_e: unknown, id: number) =>
      id === 3 ? { id: 3, login: 'ana', salario: '3000000.50000000' } : null,
    ),
    bloquearUsuario: vi.fn(async (_t: unknown, id: number) => id === 3),
    registrarHistorial: vi.fn(),
    camposAdicionales: vi.fn(async () => [
      { nombre: 'pin_admin', tipo: 'varchar' },
      { nombre: 'eps', tipo: 'sellist' },
      { nombre: 'fechaingreso', tipo: 'date' },
      { nombre: 'fk_societe', tipo: 'int' },
    ]),
    extras: vi.fn(async () => ({
      pin_admin: '1234',
      eps: '41',
      fechaingreso: '2019-10-12',
      fk_societe: '5',
    })),
    cuentas: vi.fn(async () => [
      { id: 2, bank: 'B', number: '1', default_rib: true, codigo_banco: '', tipo_cuenta: 'D' },
      { id: 5, bank: 'C', number: '2', default_rib: true, codigo_banco: '07', tipo_cuenta: 'S' },
      { id: 1, bank: '0', number: null, default_rib: false, codigo_banco: '', tipo_cuenta: 'S' },
    ]),
    libranzas: vi.fn(async () => []),
    seguridadSocial: vi.fn(async (_e: unknown, c: string) => [{ id: '1', label: c }]),
    conceptosContratos: vi.fn(async () => []),
    ica: vi.fn(async () => []),
    roles: vi.fn(async () => []),
    centrosCostos: vi.fn(async () => []),
    tercero: vi.fn(async (_e: unknown, id: number) =>
      id === 5 ? { id: 5, label: 'Banco' } : null,
    ),
    valorUsuario: vi.fn(async () => '3000000'),
    valorExtra: vi.fn(async () => '40'),
    actualizarUsuario: vi.fn(),
    guardarExtra: vi.fn(),
    registrarOperacion: vi.fn(),
    agregarLibranza: vi.fn(async () => 9),
    existeLibranza: vi.fn(async (_t: unknown, idL: number) => idL === 7),
    anularLibranza: vi.fn(async () => 1),
    liquidaciones: vi.fn(async () => ({ filas: [], total: 0 })),
  };
  const cuentas = {
    bloquearCuenta: vi.fn(async (_t: unknown, idC: number) => idC === 2),
    marcarPredeterminada: vi.fn(),
  };
  const auditoria = {
    agendaActiva: vi.fn(async () => true),
    foto: vi.fn(async () => new Map()),
    registrar: vi.fn(async () => []),
  };
  const cuentaPago = { sincronizarClasico: vi.fn(async () => undefined) };
  const servicio = new PerfilNominaService(
    repo as never,
    cuentas as never,
    auditoria as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 8, 15, 4, 5) },
    cuentaPago as never,
  );
  return { servicio, repo, cuentas, auditoria, cuentaPago };
}

describe('PerfilNominaService', () => {
  it('perfil: listas, opciones sin el PIN, predeterminada de mayor id y log de consulta', async () => {
    const { servicio, repo } = crear();
    const p = await servicio.perfil(actor, 3);
    expect(p.salary).toBe('3000001');
    expect(p.options).toEqual({
      options_eps: '41',
      options_fechaingreso: '2019-10-12',
      options_fk_societe: '5',
    });
    expect(p.rib_default).toBe(5);
    expect(p.tercero_asignado).toEqual({ id: 5, label: 'Banco' });
    expect(p.bancos.map((b) => b.label)).toEqual([
      'B — 1 (Cta. Corriente)',
      'C — 2 (Cta. Ahorros)',
      // Como PHP: trim solo en los extremos ("—" + número vacío deja dos espacios).
      '—  (Cta. Ahorros)',
    ]);
    expect(p.tipos_cesantias).toEqual([{ id: '1', label: 'cesantias' }]);
    // Corrige Dolibarr: hora local de 24 horas.
    expect(repo.registrarHistorial).toHaveBeenCalledWith(expect.anything(), {
      idAutor: 1,
      idUsuario: 1,
      descripcion: 'El usuario 1 consultó Perfil de Nómina de ID: 3',
      ahora: '2026-12-08 15:04:05',
    });
  });

  it('perfil de un usuario que no existe: 404', async () => {
    await expect(crear().servicio.perfil(actor, 99)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('salario: guarda, registra la operación con el anterior de la base y audita', async () => {
    const { servicio, repo, auditoria } = crear();
    await expect(
      servicio.actualizarCampo(actor, 3, 'salary', { valor: '3500000.50' }),
    ).resolves.toEqual({
      msg: 'Campo salary actualizado correctamente',
    });
    expect(repo.actualizarUsuario).toHaveBeenCalledWith({}, 3, 'salary', '3500000.5');
    expect(repo.registrarOperacion).toHaveBeenCalledWith(
      {},
      {
        idUsuario: 3,
        idAutor: 1,
        anterior: '3000000',
        nuevo: '3500000.50',
        tipo: 6,
      },
    );
    expect(auditoria.registrar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ pestana: 'nomina', idUsuario: 3, agenda: true }),
    );
  });

  it('EPS: campo adicional con su operación (tipo 4); fk_soc va a fk_societe', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizarCampo(actor, 3, 'eps', { valor: '41' });
    expect(repo.guardarExtra).toHaveBeenCalledWith({}, 3, 'eps', '41');
    expect(repo.registrarOperacion).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ anterior: '40', nuevo: '41', tipo: 4 }),
    );
    await servicio.actualizarCampo(actor, 3, 'fk_soc', { valor: null });
    expect(repo.guardarExtra).toHaveBeenLastCalledWith({}, 3, 'fk_societe', null);
  });

  it('campo fuera de la lista: 400 sin tocar la base', async () => {
    const { servicio, repo } = crear();
    await expect(
      servicio.actualizarCampo(actor, 3, 'pin_admin', { valor: '1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.actualizarCampo(actor, 3, 'toString', { valor: '1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.guardarExtra).not.toHaveBeenCalled();
  });

  it('usuario inexistente al guardar: 404', async () => {
    await expect(
      crear().servicio.actualizarCampo(actor, 99, 'eps', { valor: '1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Corrige Dolibarr: cuenta predeterminada de otro usuario → 404 (no quita la actual)', async () => {
    const { servicio, cuentas, cuentaPago } = crear();
    await expect(
      servicio.actualizarCampo(actor, 3, 'selectfk_bank', { valor: 8 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(cuentas.marcarPredeterminada).not.toHaveBeenCalled();
    expect(cuentaPago.sincronizarClasico).not.toHaveBeenCalled();
    await expect(
      servicio.actualizarCampo(actor, 3, 'selectfk_bank', { valor: '2' }),
    ).resolves.toEqual({
      msg: 'Cuenta predeterminada actualizada',
    });
    expect(cuentas.marcarPredeterminada).toHaveBeenCalledWith({}, 2, 3);
    // La nueva predeterminada se copia al ERP clásico en la misma transacción.
    expect(cuentaPago.sincronizarClasico).toHaveBeenCalledWith({}, 3);
    await expect(servicio.actualizarCampo(actor, 3, 'selectfk_bank', { valor: 0 })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('libranzas: valor redondeado a pesos, validaciones, y anular solo las del empleado', async () => {
    const { servicio, repo } = crear();
    await servicio.agregarLibranza(actor, 3, {
      valor: '150000.5',
      cuotas: 10,
      pagadas: 2,
      fk_tercero: 5,
      descripcion: 'Crédito',
    });
    expect(repo.agregarLibranza).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        valor: '150001',
        cuotas: 10,
        pagadas: 2,
        idTercero: 5,
        idAutor: 1,
      }),
    );
    for (const malo of [
      { valor: 0, cuotas: 1 },
      { valor: 'x', cuotas: 1 },
      { valor: 1000, cuotas: 0 },
      { valor: 1000, cuotas: 2, pagadas: 3 },
      { valor: 1000, cuotas: 2, fk_tercero: 77 },
    ]) {
      await expect(servicio.agregarLibranza(actor, 3, malo)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    // Corrige Dolibarr: anulaba la libranza aunque fuera de otro empleado.
    await expect(servicio.eliminarLibranza(actor, 3, 8)).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.anularLibranza).not.toHaveBeenCalled();
    await expect(servicio.eliminarLibranza(actor, 3, 7)).resolves.toMatchObject({
      msg: 'Libranza eliminada',
    });
  });

  it('deducción: solo el valor (Corrige Dolibarr: sin soporte guardaba "Sin_archivo")', async () => {
    const { servicio, repo } = crear();
    await servicio.guardarDeduccion(actor, 3, 'housingInterest', { valor: '1500000.555' });
    expect(repo.guardarExtra).toHaveBeenCalledTimes(1);
    expect(repo.guardarExtra).toHaveBeenCalledWith({}, 3, 'housingInterest', '1500000.56');
    await servicio.guardarDeduccion(actor, 3, 'dependents', { valor: '' });
    expect(repo.guardarExtra).toHaveBeenLastCalledWith({}, 3, 'dependents', '0');
    await expect(servicio.guardarDeduccion(actor, 3, 'otro', { valor: 1 })).rejects.toMatchObject({
      response: { error: 'Contenedor no válido' },
    });
    await expect(
      servicio.guardarDeduccion(actor, 3, 'dependents', { valor: -1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('Corrige Dolibarr: liquidaciones solo del usuario pedido, con consulta validada', async () => {
    const { servicio, repo } = crear();
    await servicio.liquidaciones(actor, 3, { cantidad: 20 });
    expect(repo.liquidaciones).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ desde: 0, cantidad: 20, filtros: [] }),
    );
    await expect(servicio.liquidaciones(actor, 3, { cantidad: 5000 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(servicio.liquidaciones(actor, 99, {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('agruparIca: por ciudad y actividad, en el orden en que llegan', () => {
    expect(
      agruparIca([
        { id: '1', label: 'Comercio', concept: 'Comercial', value: '0.966', city: 'Tunja' },
        { id: '2', label: 'Industria', concept: 'Industrial', value: '0.7', city: 'Duitama' },
        { id: '3', label: 'Otro', concept: 'Comercial', value: '1', city: 'Tunja' },
      ]),
    ).toEqual([
      {
        ciudad: 'Tunja',
        actividades: [
          {
            nombre: 'Comercial',
            opciones: [
              { id: '1', label: 'Comercio (0.966%)', value: '0.966' },
              { id: '3', label: 'Otro (1%)', value: '1' },
            ],
          },
        ],
      },
      {
        ciudad: 'Duitama',
        actividades: [
          {
            nombre: 'Industrial',
            opciones: [{ id: '2', label: 'Industria (0.7%)', value: '0.7' }],
          },
        ],
      },
    ]);
  });
});
